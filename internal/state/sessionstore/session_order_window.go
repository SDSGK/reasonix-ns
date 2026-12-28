package sessionstore

import (
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"

	"reasonix/internal/state/store"
)

type rankedMiss struct {
	entry fs.DirEntry
	full  string
	print listPrint
	rank  int64
	info  SessionOrderInfo
	skip  bool
}

func ListSessionOrderWindow(dir string, limit int) ([]SessionOrderInfo, bool, error) {
	if limit <= 0 {
		rows, err := ListSessionOrder(dir)
		return rows, true, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, true, nil
		}
		return nil, true, err
	}
	stamps := newStampSet(entries)
	index := loadListIndex(dir)
	if len(index.Entries) == 0 {
		rows, complete := coldSessionOrderWindow(dir, entries, stamps, limit)
		return rows, complete, nil
	}
	return warmSessionOrderWindow(dir, entries, stamps, index, limit)
}

func coldSessionOrderWindow(dir string, entries []fs.DirEntry, stamps stampSet, limit int) ([]SessionOrderInfo, bool) {
	var candidates []fs.DirEntry
	for _, e := range entries {
		if !e.IsDir() && store.IsSessionTranscriptName(e.Name()) {
			candidates = append(candidates, e)
		}
	}
	sort.Slice(candidates, func(i, j int) bool { return candidates[i].Name() > candidates[j].Name() })
	take := min(len(candidates), limit*2)
	var misses []rankedMiss
	for _, e := range candidates[:take] {
		full := filepath.Join(dir, e.Name())
		if print, ok := stamps.of(e, full); ok {
			misses = append(misses, rankedMiss{entry: e, full: full, print: print, rank: print.Transcript.Mod})
		}
	}
	readRankedMisses(misses)
	out := make([]SessionOrderInfo, 0, len(misses))
	for _, m := range misses {
		if !m.skip {
			out = append(out, m.info)
		}
	}
	sortSessionOrder(out)
	if take < len(candidates) {
		return out[:min(len(out), limit)], false
	}
	return out, true
}

func warmSessionOrderWindow(dir string, entries []fs.DirEntry, stamps stampSet, index listIndex, limit int) ([]SessionOrderInfo, bool, error) {
	var out []SessionOrderInfo
	var misses []rankedMiss
	reused := 0
	for _, e := range entries {
		if e.IsDir() || !store.IsSessionTranscriptName(e.Name()) {
			continue
		}
		full := filepath.Join(dir, e.Name())
		print, ok := stamps.of(e, full)
		if !ok {
			continue
		}
		if was, hit := index.Entries[e.Name()]; hit && was.Print == print {
			reused++
			if !was.Skip {
				info := was.Info
				info.Path = full
				out = append(out, info)
			}
			continue
		}
		misses = append(misses, rankedMiss{entry: e, full: full, print: print, rank: print.Transcript.Mod})
	}
	sort.Slice(misses, func(i, j int) bool { return misses[i].rank > misses[j].rank })
	take := min(len(misses), limit*2)
	readRankedMisses(misses[:take])
	for _, m := range misses[:take] {
		if !m.skip {
			out = append(out, m.info)
		}
	}
	if take == len(misses) {
		saveWindowIndex(dir, stamps, index, misses, reused)
	}
	sortSessionOrder(out)
	if take < len(misses) {
		return out[:min(len(out), limit)], false, nil
	}
	return out, true, nil
}

func readRankedMisses(misses []rankedMiss) {
	var next atomic.Int64
	var wg sync.WaitGroup
	for range min(orderReaders, max(1, len(misses))) {
		wg.Go(func() {
			for {
				i := int(next.Add(1)) - 1
				if i >= len(misses) {
					return
				}
				misses[i].info, misses[i].skip = orderInfoOf(misses[i].full, misses[i].entry)
			}
		})
	}
	wg.Wait()
}

func sortSessionOrder(out []SessionOrderInfo) {
	sort.Slice(out, func(i, j int) bool {
		if out[i].LastActivityAt.Equal(out[j].LastActivityAt) {
			return out[i].Path < out[j].Path
		}
		return out[i].LastActivityAt.After(out[j].LastActivityAt)
	})
}

func saveWindowIndex(dir string, stamps stampSet, index listIndex, misses []rankedMiss, reused int) {
	next := make(map[string]listIndexEntry, len(index.Entries)+len(misses))
	for _, m := range misses {
		next[m.entry.Name()] = listIndexEntry{Print: m.print, Skip: m.skip, Info: m.info}
	}
	for name, was := range index.Entries {
		if _, done := next[name]; done {
			continue
		}
		if e, ok := stamps.byName[name]; ok {
			if p, ok := stamps.of(e, filepath.Join(dir, name)); ok && p == was.Print {
				next[name] = was
			}
		}
	}
	saveListIndex(dir, index, next, reused)
}

func ListNativeSessionsWindow(dir string, limit int) ([]SessionInfo, bool, error) {
	ordered, complete, err := ListSessionOrderWindow(dir, limit)
	if err != nil {
		return nil, true, err
	}
	var out []SessionInfo
	for _, session := range ordered {
		preview, turns := session.Preview, session.Turns
		if sessionListingCountsNeedRefresh(session.SchemaVersion, turns) {
			if !sessionArtifactsHaveContent(session.Path) {
				continue
			}
			if strings.TrimSpace(preview) == "" {
				preview = "History is being indexed — " + filepath.Base(session.Path)
			}
			out = append(out, sessionInfoFromOrder(session, preview, turns, false))
			continue
		}
		if turns == 0 {
			continue
		}
		out = append(out, sessionInfoFromOrder(session, preview, turns, true))
	}
	return out, complete, nil
}
