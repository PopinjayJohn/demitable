// Package vault reads, indexes and watches a campaign vault: a directory of
// markdown notes.
//
// A vault is untrusted input. Size caps are enforced on load, and every
// note is parsed through internal/vault/frontmatter rather than by
// re-parsing YAML here.
package vault

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/PopinjayJohn/demitable/internal/store"
	"github.com/PopinjayJohn/demitable/internal/uid"
	"github.com/PopinjayJohn/demitable/internal/vault/frontmatter"
)

// Size caps for untrusted input.
const (
	MaxNoteBytes        = 8 * 1024 * 1024
	MaxFrontmatterBytes = 1 * 1024 * 1024
	MaxFrontmatterDepth = 32
	MaxFrontmatterKeys  = 10000
)

// Note is one parsed note in the vault.
type Note struct {
	Path             string // vault-relative, slash-separated
	UID              string
	Name             string
	Type             string
	System           string
	Campaign         string
	Kind             string
	Player           string
	Workflow         string
	Visibility       string
	Grants           []string
	Revealed         []string
	RevealedAudience map[string]RevealAudience
	Discovered       []string

	// Raw is the original file bytes.
	Raw []byte
	// Body is the original markdown body (after frontmatter).
	Body string
	// Prose is the extracted searchable prose.
	Prose string
	// Headings are the section headings, in document order.
	Headings []string
	// Links are the links found in the body.
	Links []Link
	// Aliases from frontmatter.
	Aliases []string
	// Tags from frontmatter.
	Tags []string
	// Hash is the sha256 of Raw, hex-encoded.
	Hash string
	// Issues are frontmatter constructs that could not be represented.
	Issues []frontmatter.Issue
	// Doc is the parsed frontmatter document.
	Doc *frontmatter.Document
	// Fields holds the GM's own (non-reserved) top-level fields, decoded.
	Fields map[string]any
	// Modified is the file's mtime.
	Modified time.Time
}

// Link is an extracted link from a note body.
type Link struct {
	Kind     string // "wikilink", "embed", "markdown"
	Target   string
	Text     string
	Resolved string
}

// ReservedFields is the twelve-name reserved set (ADR-0040).
var ReservedFields = map[string]bool{
	"type": true, "uid": true, "name": true, "system": true,
	"campaign": true, "kind": true, "player": true, "workflow": true,
	"visibility": true, "grants": true, "revealed": true, "discovered": true,
}

// Vault is an in-memory index over a campaign directory.
type Vault struct {
	Root string

	mu     sync.RWMutex
	Notes  map[string]*Note // uid -> note
	ByPath map[string]*Note // rel path -> note
	Order  []string         // uids in load order

	Literal *LiteralIndex
	Store   *store.Store

	// DataSources names vault-relative folders whose notes are evaluated
	// without the campaign-membership requirement (ADR-0071). Set from
	// vault config after Open; empty means no exception. The slice must
	// be normalised (see NormalizeDataSources) before use.
	DataSources []string

	// lastEventUnixNano is set by the watcher when a change is processed;
	// tests measure the fsnotify round-trip from it. Unix nanos in an
	// atomic: processPath runs on debounced timer goroutines while
	// readers poll concurrently, and a time.Time field races (-race).
	lastEventUnixNano atomic.Int64
}

// Open reads a vault from disk.
func Open(root string) (*Vault, error) {
	v := &Vault{
		Root:    root,
		Notes:   map[string]*Note{},
		ByPath:  map[string]*Note{},
		Literal: NewLiteralIndex(),
	}
	st, err := store.Open(":memory:")
	if err != nil {
		return nil, err
	}
	if err := st.Migrate(); err != nil {
		st.Close()
		return nil, err
	}
	v.Store = st
	if err := v.Load(); err != nil {
		st.Close()
		return nil, err
	}
	return v, nil
}

// Load parses every markdown note under root.
func (v *Vault) Load() error {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.Notes = map[string]*Note{}
	v.ByPath = map[string]*Note{}
	v.Order = nil
	v.Literal = NewLiteralIndex()

	var files []string
	err := filepath.WalkDir(v.Root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			// Skip the app-private directory.
			if d.Name() == ".demitable" {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") {
			return nil
		}
		if !strings.HasSuffix(strings.ToLower(d.Name()), ".md") {
			return nil
		}
		rel, _ := filepath.Rel(v.Root, p)
		rel = filepath.ToSlash(rel)
		files = append(files, rel)
		return nil
	})
	if err != nil {
		return fmt.Errorf("vault: walk: %w", err)
	}
	sort.Strings(files)
	// Parse in parallel: the parse is ~88% of the index cost and is
	// embarrassingly parallel across files (ADR-0055).
	type result struct {
		rel  string
		note *Note
		err  error
	}
	n := len(files)
	if n == 0 {
		return nil
	}
	workers := 8
	if workers > n {
		workers = n
	}
	jobs := make(chan string, n)
	res := make(chan result, n)
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for rel := range jobs {
				note, err := v.parseFile(rel)
				res <- result{rel: rel, note: note, err: err}
			}
		}()
	}
	for _, rel := range files {
		jobs <- rel
	}
	close(jobs)
	go func() { wg.Wait(); close(res) }()
	// preserve load order
	byRel := map[string]*Note{}
	for r := range res {
		if r.err != nil {
			continue
		}
		byRel[r.rel] = r.note
	}
	for _, rel := range files {
		if note, ok := byRel[rel]; ok {
			v.addNote(note)
		}
	}
	// Rebuild the SQLite query cache from the loaded notes.
	if v.Store != nil {
		v.Store.DB().Exec("DELETE FROM notes")
		records := make([]store.NoteRecord, 0, len(v.Notes))
		for _, n := range v.Notes {
			records = append(records, noteToRecord(n))
		}
		// preserve order
		ordered := make([]store.NoteRecord, 0, len(v.Order))
		for _, uid := range v.Order {
			if n, ok := v.Notes[uid]; ok {
				ordered = append(ordered, noteToRecord(n))
			}
		}
		if len(ordered) > 0 {
			v.Store.UpsertNotes(ordered)
		}
	}
	return nil
}

func (v *Vault) parseFile(rel string) (*Note, error) {
	full := filepath.Join(v.Root, filepath.FromSlash(rel))
	info, err := os.Stat(full)
	if err != nil {
		return nil, err
	}
	if info.Size() > MaxNoteBytes {
		return nil, fmt.Errorf("vault: note larger than %d bytes: %s", MaxNoteBytes, rel)
	}
	data, err := os.ReadFile(full)
	if err != nil {
		return nil, err
	}
	doc, err := frontmatter.Parse(data)
	if err != nil {
		return nil, fmt.Errorf("vault: parse %s: %w", rel, err)
	}
	if doc.HasBlock {
		if len(doc.Block.Raw) > MaxFrontmatterBytes {
			return nil, fmt.Errorf("vault: frontmatter larger than %d bytes: %s", MaxFrontmatterBytes, rel)
		}
		if err := checkBounds(doc.Block.Doc); err != nil {
			return nil, fmt.Errorf("vault: %s: %w", rel, err)
		}
	}
	note := &Note{
		Path:     rel,
		Raw:      data,
		Body:     string(doc.Body),
		Issues:   []frontmatter.Issue{},
		Doc:      doc,
		Modified: info.ModTime(),
		Fields:   map[string]any{},
	}
	sum := sha256.Sum256(data)
	note.Hash = hex.EncodeToString(sum[:])

	// reserved fields
	if doc.HasBlock {
		for _, iss := range doc.Block.Issues {
			note.Issues = append(note.Issues, iss)
		}
		for _, f := range doc.Block.Fields {
			key := strings.ToLower(f.Key)
			val := frontmatter.ValueOf(f.ValueNode)
			switch key {
			case "uid":
				if f.HasValue {
					note.UID = scalarString(val)
				}
			case "name":
				note.Name = scalarString(val)
			case "type":
				note.Type = scalarString(val)
			case "system":
				note.System = scalarString(val)
			case "campaign":
				note.Campaign = scalarString(val)
			case "kind":
				note.Kind = scalarString(val)
			case "player":
				note.Player = scalarString(val)
			case "workflow":
				note.Workflow = scalarString(val)
			case "visibility":
				note.Visibility = scalarString(val)
			case "grants":
				note.Grants = stringSlice(val)
			case "revealed":
				ids, aud := parseRevealed(val)
				note.Revealed = ids
				note.RevealedAudience = aud
			case "discovered":
				note.Discovered = stringSlice(val)
			default:
				if f.IsStringKey {
					note.Fields[f.Key] = val
					switch strings.ToLower(f.Key) {
					case "aliases":
						note.Aliases = stringSlice(val)
					case "tags":
						note.Tags = stringSlice(val)
					}
				}
			}
		}
	}

	if note.UID == "" {
		u, err := uid.New()
		if err != nil {
			return nil, fmt.Errorf("vault: uid: %w", err)
		}
		note.UID = u
	}
	if note.Name == "" {
		note.Name = strings.TrimSuffix(filepath.Base(rel), filepath.Ext(rel))
	}

	// plaintext extraction + headings + links
	opts := frontmatterExtractOpts(note)
	_ = opts
	text, headings, links := extractPlaintext(string(doc.Body), note)
	note.Prose = text
	note.Headings = headings
	note.Links = links

	return note, nil
}

// Note has Prose field
// add to struct via init? We'll add field in struct above.

func scalarString(v frontmatter.Value) string {
	switch v.Kind {
	case frontmatter.KindString:
		return v.Str
	case frontmatter.KindBool:
		if v.Bool {
			return "true"
		}
		return "false"
	}
	return v.String()
}

func stringSlice(v frontmatter.Value) []string {
	if v.Kind == frontmatter.KindList {
		out := make([]string, 0, len(v.List))
		for _, e := range v.List {
			out = append(out, scalarString(e))
		}
		return out
	}
	if v.Kind == frontmatter.KindString || v.Kind == frontmatter.KindLink {
		return []string{v.Str}
	}
	return nil
}

// placeholder for extract opts
func frontmatterExtractOpts(n *Note) interface{} { return nil }

// Prose field added below via separate? Go struct needs field. Add to Note struct.
// We'll instead add field now by editing struct? Already wrote struct without Prose. Need edit.

// addNote registers a note in the vault and the literal index.
func (v *Vault) addNote(n *Note) {
	v.Notes[n.UID] = n
	v.ByPath[n.Path] = n
	v.Order = append(v.Order, n.UID)
	v.Literal.Add(n)
}

// GetNote returns a note by uid.
// LastEvent reports when the watcher last processed a change, or the
// zero time if it never has. Safe for concurrent pollers.
func (v *Vault) LastEvent() time.Time {
	if v == nil {
		return time.Time{}
	}
	if ns := v.lastEventUnixNano.Load(); ns != 0 {
		return time.Unix(0, ns)
	}
	return time.Time{}
}

// noteEvent stamps a processed watcher change. The watcher fires it
// from debounced timer goroutines; the atomic keeps -race quiet.
func (v *Vault) noteEvent() {
	if v == nil {
		return
	}
	v.lastEventUnixNano.Store(time.Now().UnixNano())
}

func (v *Vault) GetNote(uid string) *Note {
	v.mu.RLock()
	defer v.mu.RUnlock()
	return v.Notes[uid]
}

// NoteByPath returns a note by relative path.
func (v *Vault) NoteByPath(rel string) *Note {
	v.mu.RLock()
	defer v.mu.RUnlock()
	return v.ByPath[rel]
}

// Notes returns a snapshot slice of notes.
func (v *Vault) AllNotes() []*Note {
	v.mu.RLock()
	defer v.mu.RUnlock()
	out := make([]*Note, 0, len(v.Order))
	for _, u := range v.Order {
		out = append(out, v.Notes[u])
	}
	return out
}

// Get implements vault.VaultService for the live vault.
func (v *Vault) Get(p Principal, uid string) (Note, error) {
	v.mu.RLock()
	defer v.mu.RUnlock()
	n, ok := v.Notes[uid]
	if !ok {
		return Note{}, fmt.Errorf("no such note: %s: %w", uid, ErrNotFound)
	}
	if !v.Visible(p, *n) {
		return Note{}, fmt.Errorf("no such note: %s: %w", uid, ErrNotFound)
	}
	return *n, nil
}

// List implements vault.VaultService for the live vault (in-memory, fast path).
func (v *Vault) List(p Principal, q Query) []Note {
	v.mu.RLock()
	defer v.mu.RUnlock()

	// Build a combined query string.
	qstr := strings.TrimSpace(q.Filter)
	parts := []string{}
	if q.Type != "" {
		parts = append(parts, fmt.Sprintf("type == %q", q.Type))
	}
	if q.Campaign != "" {
		parts = append(parts, fmt.Sprintf("campaign == %q", q.Campaign))
	}
	for k, val := range q.Fields {
		parts = append(parts, fmt.Sprintf("%s == %q", k, val))
	}
	if qstr != "" {
		parts = append([]string{qstr}, parts...)
	}
	combined := strings.Join(parts, " and ")

	var expr store.Expr
	if strings.TrimSpace(combined) != "" {
		e, err := store.ParseQuery(combined)
		if err != nil {
			return []Note{}
		}
		expr = e
	}

	lookup := func(n *Note) func(string) any {
		return func(path string) any {
			return vaultPathValue(*n, path)
		}
	}

	var out []Note
	for _, uid := range v.Order {
		n := v.Notes[uid]
		if n == nil {
			continue
		}
		nn := *n
		if !v.Visible(p, nn) {
			continue
		}
		if expr != nil {
			if !store.EvalExpr(expr, lookup(&nn)) {
				continue
			}
		}
		out = append(out, nn)
	}
	sortNotes(out, q.Sort, q.Desc)
	if q.Offset > 0 {
		if q.Offset >= len(out) {
			out = nil
		} else {
			out = out[q.Offset:]
		}
	}
	if q.Limit > 0 && len(out) > q.Limit {
		out = out[:q.Limit]
	}
	if out == nil {
		out = []Note{}
	}
	return out
}

// ListPage is the cursor-aware variant used by REST and (in O3) by MCP.
// It returns the visible notes, the next opaque cursor, and any error.
func (v *Vault) ListPage(p Principal, q Query) ([]Note, string, error) {
	if v.Store == nil {
		// Fallback for a Vault without a store (should not happen in
		// production). Keeps the old in-memory path working.
		return v.listInMemory(p, q), "", nil
	}
	// Compute the visible set for every caller, GM included.
	// `visibility: private` belongs to its player and nobody else, not
	// even the GM (ADR-0048), so an unrestricted GM path would leak a
	// private note into list views that the single-note endpoint 404s.
	// ListPage must agree with Visible on every path.
	allowed := []string{}
	v.mu.RLock()
	for _, uid := range v.Order {
		n := v.Notes[uid]
		if n == nil {
			continue
		}
		if v.Visible(p, *n) {
			allowed = append(allowed, uid)
		}
	}
	v.mu.RUnlock()

	// Build the query string from the structured Query fields when no
	// explicit filter string was given.
	qstr := strings.TrimSpace(q.Filter)
	parts := []string{}
	if q.Type != "" {
		parts = append(parts, fmt.Sprintf("type == %q", q.Type))
	}
	if q.Campaign != "" {
		parts = append(parts, fmt.Sprintf("campaign == %q", q.Campaign))
	}
	for k, val := range q.Fields {
		parts = append(parts, fmt.Sprintf("%s == %q", k, val))
	}
	if qstr != "" {
		parts = append([]string{qstr}, parts...)
	}
	combined := strings.Join(parts, " and ")

	req := store.QueryRequest{
		Query:   combined,
		Sort:    q.Sort,
		Desc:    q.Desc,
		Limit:   q.Limit,
		Offset:  q.Offset,
		Cursor:  q.Cursor,
		Allowed: allowed,
	}
	res, err := v.Store.Query(req)
	if err != nil {
		return []Note{}, "", err
	}
	v.mu.RLock()
	defer v.mu.RUnlock()
	out := make([]Note, 0, len(res.UIDs))
	for _, uid := range res.UIDs {
		if n, ok := v.Notes[uid]; ok {
			out = append(out, *n)
		}
	}
	return out, res.NextCursor, nil
}

// listInMemory keeps the pre-O2 in-memory behaviour as a fallback.
func (v *Vault) listInMemory(p Principal, q Query) []Note {
	v.mu.RLock()
	defer v.mu.RUnlock()
	filters := parseFilters(q)
	var out []Note
	for _, uid := range v.Order {
		n := v.Notes[uid]
		if n == nil {
			continue
		}
		nn := *n
		if !v.Visible(p, nn) {
			continue
		}
		if q.Type != "" && nn.Type != q.Type {
			continue
		}
		if q.Campaign != "" && nn.Campaign != q.Campaign {
			continue
		}
		if !matchFilters(nn, filters) {
			continue
		}
		out = append(out, nn)
	}
	sortNotes(out, q.Sort, q.Desc)
	if q.Offset > 0 {
		if q.Offset >= len(out) {
			out = nil
		} else {
			out = out[q.Offset:]
		}
	}
	if q.Limit > 0 && len(out) > q.Limit {
		out = out[:q.Limit]
	}
	if out == nil {
		out = []Note{}
	}
	return out
}

// Literal returns the live vault's literal index.
func (v *Vault) LiteralIndex() *LiteralIndex {
	v.mu.RLock()
	defer v.mu.RUnlock()
	return v.Literal
}

// AssetPaths returns the vault-relative paths of every non-note file under
// the vault root. Assets live anywhere in the tree; notes are *.md.
func (v *Vault) AssetPaths() []string {
	if v.Root == "" {
		return nil
	}
	var out []string
	_ = filepath.WalkDir(v.Root, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(v.Root, p)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if strings.HasSuffix(strings.ToLower(rel), ".md") {
			return nil
		}
		out = append(out, rel)
		return nil
	})
	return out
}

// AssetBytes reads an asset's bytes, refusing paths that escape the root.
func (v *Vault) AssetBytes(path string) ([]byte, error) {
	if v.Root == "" {
		return nil, fmt.Errorf("vault: no root")
	}
	clean := filepath.ToSlash(filepath.Clean(path))
	if clean == "." || strings.HasPrefix(clean, "..") || strings.HasPrefix(clean, "/") {
		return nil, fmt.Errorf("vault: bad asset path %q", path)
	}
	full := filepath.Join(v.Root, filepath.FromSlash(clean))
	data, err := os.ReadFile(full)
	if err != nil {
		return nil, err
	}
	return data, nil
}

// WriteAsset writes an asset file (vault-relative path) and records the
// write in the journal so it is revertible like every other mutation. It
// does not overwrite: callers must check existence first. The in-memory
// index is not rebuilt here; the caller invokes Load.
func (v *Vault) WriteAsset(actor, rel string, data []byte) error {
	if v.Root == "" {
		return fmt.Errorf("vault: no root")
	}
	clean := filepath.ToSlash(filepath.Clean(rel))
	if clean == "." || strings.HasPrefix(clean, "..") || strings.HasPrefix(clean, "/") {
		return fmt.Errorf("vault: bad asset path %q", rel)
	}
	full := filepath.Join(v.Root, filepath.FromSlash(clean))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return err
	}
	// journal before write
	if _, err := NewJournal(v.Root).AppendWrite(actor, "upload", "create", "", clean, "", nil, data, nil); err != nil {
		return fmt.Errorf("vault: journal write: %w", err)
	}
	if err := os.WriteFile(full, data, 0o644); err != nil {
		return err
	}
	return nil
}

// UpdateNote replaces a note's file content after a write.
func (v *Vault) UpdateNote(uid string, data []byte) error {
	v.mu.RLock()
	n := v.Notes[uid]
	v.mu.RUnlock()
	if n == nil {
		return fmt.Errorf("vault: unknown note %s", uid)
	}
	full := filepath.Join(v.Root, filepath.FromSlash(n.Path))
	if err := os.WriteFile(full, data, 0o644); err != nil {
		return err
	}
	newNote, err := v.parseFile(n.Path)
	if err != nil {
		return err
	}
	newNote.UID = uid
	v.mu.Lock()
	v.Notes[uid] = newNote
	v.ByPath[n.Path] = newNote
	v.mu.Unlock()
	v.Literal.Rebuild(v)
	return nil
}

// WriteNoteJournaled writes a note and records the before and after bytes in
// the journal, so the write is revertible — docs/plugin-api.md §8 promises
// that a disabled plugin's writes remain in the journal.
//
// The write and the journal entry are kept together: if the journal cannot
// record it, the file is restored and the write is refused. An unjournalled
// write is not revertible, and silently accepting one would break the
// promise a GM relies on when disabling a plugin mid-session.
func (v *Vault) WriteNoteJournaled(actor, source, uid string, data []byte) error {
	v.mu.RLock()
	n := v.Notes[uid]
	v.mu.RUnlock()
	if n == nil {
		return fmt.Errorf("vault: unknown note %s", uid)
	}
	before := append([]byte(nil), n.Raw...)
	if err := v.UpdateNote(uid, data); err != nil {
		return err
	}
	if _, err := NewJournal(v.Root).AppendWrite(actor, source, "update", uid, n.Path, "", before, data, nil); err != nil {
		if rbErr := v.UpdateNote(uid, before); rbErr != nil {
			return fmt.Errorf("vault: journal write failed and rollback failed: %w (rollback: %v)", err, rbErr)
		}
		return fmt.Errorf("vault: journal write: %w", err)
	}
	return nil
}

// WriteNoteJournaledBatch is WriteNoteJournaled with an explicit batch id and
// revision for session write-back (ADR-0039). It records the revision in the
// journal entry so idempotency and tombstones can distinguish re-applies.
func (v *Vault) WriteNoteJournaledBatch(actor, source, uid, batchID string, revision int, data []byte) error {
	v.mu.RLock()
	n := v.Notes[uid]
	v.mu.RUnlock()
	if n == nil {
		return fmt.Errorf("vault: unknown note %s", uid)
	}
	before := append([]byte(nil), n.Raw...)
	if err := v.UpdateNote(uid, data); err != nil {
		return err
	}
	if _, err := NewJournal(v.Root).AppendWriteWithRevision(actor, source, "update", uid, n.Path, batchID, revision, before, data, nil); err != nil {
		if rbErr := v.UpdateNote(uid, before); rbErr != nil {
			return fmt.Errorf("vault: journal write failed and rollback failed: %w (rollback: %v)", err, rbErr)
		}
		return fmt.Errorf("vault: journal write: %w", err)
	}
	return nil
}

// DeleteNoteJournaled removes a note and records the deletion in the journal,
// so it is revertible like every other app-initiated write. The before bytes
// are stored; reverting restores the file. The in-memory index is rebuilt
// from the on-disk state by the caller (or by a watcher) after revert.
func (v *Vault) DeleteNoteJournaled(actor, source, uid string) error {
	v.mu.RLock()
	n := v.Notes[uid]
	v.mu.RUnlock()
	if n == nil {
		return fmt.Errorf("vault: unknown note %s", uid)
	}
	before := append([]byte(nil), n.Raw...)
	if _, err := NewJournal(v.Root).AppendWrite(actor, source, "delete", uid, n.Path, "", before, nil, nil); err != nil {
		return fmt.Errorf("vault: journal write: %w", err)
	}
	full := filepath.Join(v.Root, filepath.FromSlash(n.Path))
	if err := os.Remove(full); err != nil {
		return fmt.Errorf("vault: delete file: %w", err)
	}
	v.mu.Lock()
	delete(v.Notes, uid)
	delete(v.ByPath, n.Path)
	filtered := v.Order[:0]
	for _, u := range v.Order {
		if u != uid {
			filtered = append(filtered, u)
		}
	}
	v.Order = filtered
	v.mu.Unlock()
	v.Literal.Rebuild(v)
	return nil
}

// SaveNote is an alias for UpdateNote; it does not journal. Callers that
// promise revertibility use WriteNoteJournaled.
func (v *Vault) SaveNote(uid string, data []byte) error { return v.UpdateNote(uid, data) }

// Content returns the original markdown content for a note.
func (n *Note) Content() string {
	// store original body? We need original markdown. Keep in Raw; extract body from Doc?
	return string(n.Raw)
}

// Prose field placeholder: add to struct.
// We'll add via edit later.
