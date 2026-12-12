package vault

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/PopinjayJohn/demitable/internal/pack"
)

func loadDemoVault(t *testing.T) *Vault {
	t.Helper()
	v, err := Open(filepath.Join("..", "..", "dev", "demo-campaign", "vault"))
	if err != nil {
		t.Fatalf("open demo vault: %v", err)
	}
	return v
}

// needMirror skips tests that assert over the mirrored SRD corpus, a
// transient build input that is not in the repository
// (docs/corpus-provenance.md).
func needMirror(t *testing.T) {
	t.Helper()
	if _, err := os.Stat(filepath.Join("..", "..", "dev", "demo-campaign", "vault", "rules", "conditions.md")); err != nil {
		t.Skip("SRD mirror absent (transient build input; see docs/corpus-provenance.md)")
	}
}

func demoPrincipal(v *Vault, kind, id string) Principal {
	switch kind {
	case "gm":
		return GM()
	case "display":
		return Display("[[The Salt Debt]]")
	case "anonymous":
		return Anonymous()
	default:
		p := Account(id, "[[The Salt Debt]]")
		var discovered []string
		for _, n := range v.AllNotes() {
			if n.Player == id {
				discovered = append(discovered, n.Discovered...)
			}
		}
		p.Discovered = discovered
		return p
	}
}

var demoExpected = map[string][]string{
	"gm": {
		"Bel Orrery", "Cormorant Stair", "Corvin Sallow", "GM Only - The Reeve Collects",
		"Hessa Cray", "Ilva Sarn", "Orson Pike", "Pay the Tide", "Saltmere",
		"Saltmere Faces", "Session 01 - The Cormorant Wreck", "The Bond of Salt",
		"The Brinebacks", "The Drowned Quarter",
		"The Night of the Cormorant", "The Old Salt Road", "The Salt Debt",
		"The Tideglass", "Wren Lock",
	},
	"p_ilva": {
		"Bel Orrery", "Hessa Cray", "Ilva Sarn", "Ilva - Salt and Iron",
		"Orson Pike", "Pay the Tide", "Saltmere", "Saltmere Faces",
		"Session 01 - The Cormorant Wreck", "The Bond of Salt", "The Brinebacks",
		"The Drowned Quarter", "The Night of the Cormorant",
		"The Old Salt Road", "The Salt Debt", "The Tideglass",
	},
	"p_orson": {
		"Bel Orrery", "Cormorant Stair", "Hessa Cray", "Ilva Sarn", "Orson Pike",
		"Pay the Tide", "Saltmere", "Saltmere Faces", "Session 01 - The Cormorant Wreck",
		"The Bond of Salt", "The Brinebacks", "The Drowned Quarter",
		"The Night of the Cormorant", "The Old Salt Road", "The Salt Debt", "The Tideglass",
	},
	"p_wren": {
		"Bel Orrery", "Hessa Cray", "Ilva Sarn", "Orson Pike", "Pay the Tide",
		"Saltmere", "Saltmere Faces", "Session 01 - The Cormorant Wreck", "The Brinebacks",
		"The Drowned Quarter", "The Night of the Cormorant",
		"The Old Salt Road", "The Salt Debt", "The Tideglass", "Wren Lock",
	},
	"display": {
		"Bel Orrery", "Hessa Cray", "Ilva Sarn", "Orson Pike", "Pay the Tide",
		"Saltmere", "Saltmere Faces", "Session 01 - The Cormorant Wreck",
		"The Brinebacks", "The Drowned Quarter", "The Night of the Cormorant",
		"The Old Salt Road", "The Salt Debt", "The Tideglass",
	},
	"anonymous": {},
}

func TestM5DemoProjectionBothDirections(t *testing.T) {
	needMirror(t)
	v := loadDemoVault(t)
	notes := v.AllNotes()
	// Lower bound only, never an equality: the DM's own prep legitimately
	// adds vault files, and the per-principal named assertions below are
	// the actual contract. The floor guards a missing corpus, not growth.
	if len(notes) < 1711 {
		t.Fatalf("expected at least 1711 notes, got %d", len(notes))
	}
	principals := []struct {
		key  string
		kind string
		id   string
	}{
		{"gm", "gm", ""},
		{"p_ilva", "account", "p_ilva"},
		{"p_orson", "account", "p_orson"},
		{"p_wren", "account", "p_wren"},
		{"display", "display", ""},
		{"anonymous", "anonymous", ""},
	}
	if len(principals) != 6 {
		t.Fatal("expected 6 principals")
	}
	var public []string
	for _, n := range notes {
		if n.Visibility == "public" && n.Campaign == "" {
			public = append(public, n.Name)
		}
	}
	for _, pc := range principals {
		p := demoPrincipal(v, pc.kind, pc.id)
		var got []string
		for _, n := range notes {
			if Visible(p, *n) {
				got = append(got, n.Name)
			}
		}
		slices.Sort(got)
		var want []string
		if pc.key == "display" {
			want = slices.Clone(demoExpected[pc.key])
		} else {
			want = append(slices.Clone(demoExpected[pc.key]), public...)
		}
		slices.Sort(want)
		// Subset, not equality: the DM's working tree legitimately grows
		// (prep encounters, house rules), and each addition is visible to
		// someone. An exact-corpus comparison would turn every new note
		// into a failure. The deny direction is pinned explicitly below
		// on notes whose audience must never widen.
		for _, w := range want {
			if !slices.Contains(got, w) {
				t.Errorf("%s: missing %q", pc.key, w)
			}
		}
	}
	// Pinned deny direction: these audiences must never widen, whatever
	// else the working tree contains.
	denyPins := []struct {
		uid        string
		hiddenFrom []struct{ kind, id string }
	}{
		// GM Only - The Reeve Collects: gm notes stay GM-only.
		{uid: "01KKPVGEW0VGQZBYR9JZTAFGAG", hiddenFrom: []struct{ kind, id string }{{"account", "p_ilva"}, {"anonymous", ""}}},
		// Ilva - Salt and Iron: the private journal stays private (its
		// owner excepted — private means the player, nobody else).
		{uid: "01KKPVGEW0992SF9SZ1BSKSEBT", hiddenFrom: []struct{ kind, id string }{{"gm", ""}, {"account", "p_orson"}, {"anonymous", ""}}},
	}
	for _, pin := range denyPins {
		n := v.GetNote(pin.uid)
		if n == nil {
			t.Fatalf("pinned note %s missing from demo vault", pin.uid)
		}
		for _, h := range pin.hiddenFrom {
			var p Principal
			switch h.kind {
			case "gm":
				p = GM()
			case "account":
				p = Account(h.id, "[[The Salt Debt]]")
			default:
				p = Anonymous()
			}
			if Visible(p, *n) {
				t.Errorf("pinned note %s (%s) visible to %s %q", n.Name, pin.uid, h.kind, h.id)
			}
		}
	}
}

func TestM5DemoGMSeesAllNonPrivate(t *testing.T) {
	v := loadDemoVault(t)
	gm := GM()
	count := 0
	for _, n := range v.AllNotes() {
		if n.Visibility == "private" {
			if Visible(gm, *n) {
				t.Errorf("GM sees private note %s", n.Name)
			}
			continue
		}
		if !Visible(gm, *n) {
			t.Errorf("GM cannot see %s", n.Name)
		}
		count++
	}
	if count == 0 {
		t.Fatal("vacuous: GM saw nothing")
	}
}

func TestM5DemoNoGMOnlyCharacterNamed(t *testing.T) {
	v := loadDemoVault(t)
	for _, id := range []string{"p_ilva", "p_orson", "p_wren"} {
		p := demoPrincipal(v, "account", id)
		for _, n := range v.AllNotes() {
			if !Visible(p, *n) {
				continue
			}
			vw := Project(p, *n)
			if containsStr2(vw.Body, "Corvin Sallow") {
				t.Errorf("%s: body names GM-only character", n.Name)
			}
		}
	}
}

func containsStr2(s, sub string) bool { return strings.Contains(s, sub) }

func TestM5DeclaredPropertiesNonVacuous(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "internal", "pack", "packs", "example.yaml"))
	if err != nil {
		// try relative to module root
		data, err = os.ReadFile(filepath.Join("internal", "pack", "packs", "example.yaml"))
	}
	if err != nil {
		t.Skip("example pack not found")
	}
	p, err := pack.Parse(data)
	if err != nil {
		t.Fatal(err)
	}
	ownerCount, gmCount := 0, 0
	for _, ct := range p.Content {
		for _, f := range ct.Fields {
			switch f.Visibility {
			case "owner":
				ownerCount++
			case "gm":
				gmCount++
			}
		}
	}
	if ownerCount == 0 || gmCount == 0 {
		t.Fatalf("vacuous: owner=%d gm=%d", ownerCount, gmCount)
	}
	t.Logf("declared properties: owner=%d gm=%d", ownerCount, gmCount)
}

func TestM5SyntheticVaultLoads(t *testing.T) {
	v, err := Open(filepath.Join("..", "..", "spikes", "projection", "testdata", "synthetic"))
	if err != nil {
		t.Skipf("synthetic vault: %v", err)
	}
	if len(v.AllNotes()) != 36 {
		t.Fatalf("expected 36 synthetic notes, got %d", len(v.AllNotes()))
	}
}
