package harbor

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/url"
	"os"
	"testing"

	"github.com/uptrace/bun"

	"github.com/ogen-app/harbor/src/database"
)

// testDB creates a fresh database on HARBOR_TEST_DSN's server and migrates it.
// Tests skip when the variable is unset.
func testDB(t *testing.T) *bun.DB {
	t.Helper()
	dsn := os.Getenv("HARBOR_TEST_DSN")
	if dsn == "" {
		t.Skip("HARBOR_TEST_DSN not set")
	}
	admin, err := database.New(dsn, false)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	name := "harbor_test_" + hex.EncodeToString(b)
	if _, err := admin.Exec("CREATE DATABASE " + name); err != nil {
		t.Fatalf("create database: %v", err)
	}
	u, _ := url.Parse(dsn)
	u.Path = "/" + name
	db, err := database.New(u.String(), false)
	if err != nil {
		t.Fatalf("connect test db: %v", err)
	}
	t.Cleanup(func() {
		_ = db.Close()
		_, _ = admin.Exec("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)")
		_ = admin.Close()
	})
	if err := database.Migrate(t.Context(), db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

func TestFeedbackTemplates(t *testing.T) {
	repo := NewFeedbackTemplateRepository(testDB(t))
	ctx := t.Context()

	seeded, err := repo.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"Thanks, it's on the list", "Fixed, thanks", "Can't reproduce", "Works as intended"}
	if len(seeded) != len(want) {
		t.Fatalf("seeded %d templates, want %d", len(seeded), len(want))
	}
	for i, tm := range seeded {
		if tm.Title != want[i] || tm.Body == "" || tm.ID == "" {
			t.Errorf("seed %d = %+v", i, tm)
		}
	}

	added := &FeedbackTemplate{Title: "Need a screenshot", Body: "Hi {first_name}, could you attach one?", UpdatedBy: "ops@ogen.app"}
	if err := repo.Create(ctx, added); err != nil {
		t.Fatal(err)
	}
	if added.ID == "" || added.Position != 5 || added.CreatedAt.IsZero() {
		t.Errorf("created = %+v", added)
	}

	added.Title, added.Position, added.UpdatedBy = "Screenshot, please", 0, "ira@ogen.app"
	if err := repo.Update(ctx, added); err != nil {
		t.Fatal(err)
	}
	list, _ := repo.List(ctx)
	if list[0].ID != added.ID || list[0].Title != "Screenshot, please" || list[0].UpdatedBy != "ira@ogen.app" {
		t.Errorf("after moving to the top: %+v", list[0])
	}

	missing := &FeedbackTemplate{ID: "00000000-0000-4000-8000-000000000000", Title: "x", Body: "x"}
	if err := repo.Update(ctx, missing); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("update unknown: %v", err)
	}
	if err := repo.Delete(ctx, added.ID); err != nil {
		t.Fatal(err)
	}
	if err := repo.Delete(ctx, added.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("delete twice: %v", err)
	}
	if err := repo.Create(ctx, &FeedbackTemplate{Title: "", Body: "x"}); err == nil {
		t.Error("an empty title was stored")
	}
}
