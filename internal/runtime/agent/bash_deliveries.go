package agent

import (
	"context"
	"sort"
	"strings"

	"reasonix/internal/contract/delivery"
	"reasonix/internal/platform/gitcmd"
	"reasonix/internal/platform/gitstatus"
)

// gitStatusSnapshot maps repo-relative paths to their porcelain status.
type gitStatusSnapshot map[string]string

func snapshotGitStatus(ctx context.Context, root string) gitStatusSnapshot {
	if strings.TrimSpace(root) == "" {
		return nil
	}
	repo, err := gitcmd.Open(ctx, root)
	if err != nil || !repo.Valid() {
		return nil
	}
	list, ok, err := gitstatus.Status(ctx, repo)
	if err != nil || !ok {
		return nil
	}
	out := make(gitStatusSnapshot, len(list))
	for _, c := range list {
		out[c.Path] = c.Status
	}
	return out
}

func (s gitStatusSnapshot) paths() []string {
	out := make([]string, 0, len(s))
	for p := range s {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

// changedGitPaths returns paths whose status changed between two snapshots.
func changedGitPaths(before, after gitStatusSnapshot) []string {
	set := map[string]bool{}
	for p, st := range after {
		if prev, ok := before[p]; !ok || prev != st {
			set[p] = true
		}
	}
	for p := range before {
		if _, ok := after[p]; !ok {
			set[p] = true
		}
	}
	out := make([]string, 0, len(set))
	for p := range set {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

// isSessionScratch reports whether a path is a throwaway temp file that the
// host deletes at session end. Scratch scripts are not part of the current
// changes and never belong in a delivery card.
func isSessionScratch(path string) bool {
	p := strings.ReplaceAll(strings.TrimSpace(path), "\\", "/")
	if strings.HasPrefix(p, "$") || strings.HasPrefix(p, "%") {
		head, _, _ := strings.Cut(p, "/")
		name := strings.Trim(head, "${}%")
		if strings.EqualFold(name, "TMPDIR") || strings.EqualFold(name, "TMP") || strings.EqualFold(name, "TEMP") {
			return true
		}
	}
	for seg := range strings.SplitSeq(p, "/") {
		low := strings.ToLower(seg)
		if low == "tmp" || low == "temp" || strings.HasPrefix(low, "reasonix-session-tmp-") {
			return true
		}
	}
	return false
}

// bashDeliveries records the project files a bash call changed (for example by
// running a script the model wrote), using the conversation's own baseline so
// only this session's net diff is reported.
func bashDeliveries(changes *sessionChanges, before gitStatusSnapshot, touched []string) []delivery.File {
	if changes == nil || len(touched) == 0 {
		return nil
	}
	created := []string{}
	for _, p := range touched {
		if _, ok := before[p]; !ok {
			created = append(created, p)
		}
	}
	changes.markCreated(created)
	changes.captureCurrent(touched)
	byPath := map[string]sessionChange{}
	for _, c := range changes.summary() {
		byPath[c.Path] = c
	}
	var out []delivery.File
	for _, p := range touched {
		if isSessionScratch(p) {
			continue
		}
		c, ok := byPath[p]
		if !ok || (c.Added == 0 && c.Removed == 0 && c.Diff == "") {
			continue
		}
		out = append(out, delivery.File{Path: c.Path, Added: c.Added, Removed: c.Removed, Diff: c.Diff})
	}
	return out
}
