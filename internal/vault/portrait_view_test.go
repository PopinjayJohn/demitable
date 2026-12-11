package vault

import (
	"testing"

	"github.com/PopinjayJohn/demitable/internal/vault/frontmatter"
)

// Portrait rides the projection at the note's own visibility (ADR-0050):
// whoever may see the note may see its portrait path, and the asset
// endpoint still gates the bytes. A caller who may not see the note
// gets no portrait.
func TestProjectPortraitFollowsNoteVisibility(t *testing.T) {
	portrait := frontmatter.Value{Kind: frontmatter.KindString, Str: "Assets/Portraits/Hessa Cray.svg"}
	mk := func(vis string) Note {
		return Note{
			UID:        "n1",
			Name:       "Hessa",
			Type:       "character",
			Visibility: vis,
			Fields:     map[string]any{"portrait": portrait},
		}
	}

	if got := Project(GM(), mk("gm")).Portrait; got != "Assets/Portraits/Hessa Cray.svg" {
		t.Fatalf("gm portrait = %q", got)
	}
	if got := Project(Account("p1", "[[C]]"), mk("party")).Portrait; got != "" {
		t.Fatalf("note without campaign membership leaks portrait: %q", got)
	}
	n := mk("party")
	n.Campaign = "[[C]]"
	if got := Project(Account("p1", "[[C]]"), n).Portrait; got != "Assets/Portraits/Hessa Cray.svg" {
		t.Fatalf("member portrait = %q", got)
	}
	hidden := mk("gm")
	if got := Project(Account("p1", "[[C]]"), hidden).Portrait; got != "" {
		t.Fatalf("gm-only portrait leaked to member: %q", got)
	}
	if got := Project(Anonymous(), hidden).Portrait; got != "" {
		t.Fatalf("gm-only portrait leaked to anonymous: %q", got)
	}
	plain := Note{UID: "n2", Visibility: "public"}
	if got := Project(Anonymous(), plain).Portrait; got != "" {
		t.Fatalf("portrait-less note gained one: %q", got)
	}
}
