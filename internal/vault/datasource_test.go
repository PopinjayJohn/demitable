package vault

import (
	"reflect"
	"testing"
)

// Data-source shelves (ADR-0071): a party note under a configured source
// folder needs no campaign membership, for any authenticated identity.
// Everything else about the audience is unchanged.
func TestVisibleDataSources(t *testing.T) {
	v := &Vault{DataSources: NormalizeDataSources([]string{"rules", "compendium"})}
	mk := func(path, vis string) Note {
		return Note{UID: "n1", Name: "N", Path: path, Visibility: vis, Workflow: "active"}
	}
	party := Account("p1", "[[Other]]")
	seat := Seat("s1", "", "[[Other]]")
	anon := Anonymous()
	otherCampaign := Account("p2", "[[Salt Debt]]")

	sourced := mk("rules/skills.md", "party")
	if !v.Visible(party, sourced) {
		t.Error("account cannot see party note under a source folder")
	}
	if !v.Visible(seat, sourced) {
		t.Error("seat cannot see party note under a source folder")
	}
	if !v.Visible(otherCampaign, sourced) {
		t.Error("other-campaign account cannot see source note")
	}
	// Prefix boundary: ruleset/ is not rules/.
	if v.Visible(party, mk("ruleset/skills.md", "party")) {
		t.Error("sibling directory treated as a source")
	}
	// Nested folders inherit the source.
	if !v.Visible(party, mk("compendium/bestiary/aberration/x.md", "party")) {
		t.Error("nested note under a source folder hidden")
	}
	// Anonymous stays out, even under a source.
	if v.Visible(anon, sourced) {
		t.Error("anonymous reads a party source note")
	}
	// Display keeps its ADR-0048 audience: no source shelf.
	if v.Visible(Display("[[Other]]"), sourced) {
		t.Error("display widened by sources")
	}
	// gm notes under a source stay GM-only.
	if v.Visible(party, mk("rules/trap.md", "gm")) {
		t.Error("gm note under a source leaked")
	}
	// Drafts stay gated even under a source.
	if v.Visible(party, Note{UID: "n2", Name: "D", Path: "rules/draft.md", Visibility: "party", Workflow: "draft"}) {
		t.Error("draft under a source leaked")
	}
	// Owner, discovered and private notes are untouched.
	owner := Note{UID: "n3", Name: "O", Path: "rules/o.md", Visibility: "owner", Player: "p9", Workflow: "active"}
	if v.Visible(party, owner) {
		t.Error("owner note under a source leaked to a stranger")
	}
	// The GM sees everything regardless.
	if !v.Visible(GM(), mk("rules/trap.md", "gm")) {
		t.Error("gm lost a gm note")
	}
	// Public notes behave as before (visible with or without sources).
	pub := mk("rules/conditions.md", "public")
	if !v.Visible(anon, pub) {
		t.Error("public note hidden from anonymous")
	}
	// Without sources configured, the old rule stands.
	plain := &Vault{}
	if plain.Visible(party, sourced) {
		t.Error("sourceless vault shows a campaign-less party note")
	}
	// The projection agrees with the audience: body served where visible.
	pv := v.Project(party, Note{UID: "n4", Name: "B", Path: "rules/b.md", Visibility: "party", Workflow: "active", Body: "visible body"})
	if pv.Body != "visible body" {
		t.Fatalf("projected body = %q, want the body", pv.Body)
	}
	hidden := v.Project(anon, Note{UID: "n5", Name: "H", Path: "rules/h.md", Visibility: "party", Workflow: "active", Body: "hidden body"})
	if hidden.Body != "" {
		t.Fatalf("projected body leaked: %q", hidden.Body)
	}
}

func TestNormalizeDataSources(t *testing.T) {
	got := NormalizeDataSources([]string{"rules", " compendium/ ", "/abs", "..", "a/../b", "", "C:\\win", "bestiary/aberration", "rules"})
	want := []string{"rules", "compendium", "bestiary/aberration", "rules"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("normalised = %q, want %q", got, want)
	}
	if got := NormalizeDataSources(nil); len(got) != 0 {
		t.Fatalf("nil normalised to %q", got)
	}
}
