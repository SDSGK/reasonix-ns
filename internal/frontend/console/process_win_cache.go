package console

// Windows starts a process per netstat/tasklist call; both are process-wide
// snapshots, so share one short-lived reading across all inspected folders.

import (
	"encoding/csv"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

const winProbeTTL = 900 * time.Millisecond

var (
	winProbeMu   sync.Mutex
	winNetstat   string
	winNetstatAt time.Time
	winTasks     map[int]bool
	winTasksAt   time.Time
)

func windowsNetstatOutput() (string, error) {
	winProbeMu.Lock()
	defer winProbeMu.Unlock()
	if !winNetstatAt.IsZero() && time.Since(winNetstatAt) < winProbeTTL {
		return winNetstat, nil
	}
	out, err := exec.Command("netstat", "-ano").Output()
	if err != nil {
		return "", err
	}
	winNetstat, winNetstatAt = string(out), time.Now()
	return winNetstat, nil
}

func windowsPortOwners(port int) ([]int, error) {
	out, err := windowsNetstatOutput()
	if err != nil {
		return nil, err
	}
	return procParseNetstatListening(out, port), nil
}

func parseTasklistPIDs(out string) map[int]bool {
	ids := map[int]bool{}
	r := csv.NewReader(strings.NewReader(out))
	r.FieldsPerRecord = -1
	for row, err := r.Read(); err == nil; row, err = r.Read() {
		if len(row) < 2 {
			continue
		}
		if pid, err := strconv.Atoi(strings.TrimSpace(row[1])); err == nil && pid > 0 {
			ids[pid] = true
		}
	}
	return ids
}

func windowsTasklistPIDs() (map[int]bool, error) {
	winProbeMu.Lock()
	defer winProbeMu.Unlock()
	if !winTasksAt.IsZero() && time.Since(winTasksAt) < winProbeTTL {
		return winTasks, nil
	}
	out, err := exec.Command("tasklist", "/NH", "/FO", "CSV").Output()
	if err != nil {
		return nil, err
	}
	winTasks, winTasksAt = parseTasklistPIDs(string(out)), time.Now()
	return winTasks, nil
}

func windowsProcAlive(pid int) bool {
	ids, err := windowsTasklistPIDs()
	return err == nil && ids[pid]
}
