package console

import "testing"

func TestParseTasklistPIDs(t *testing.T) {
	out := "\"Image Name\",\"PID\",\"Session Name\",\"Mem Usage\"\r\n" +
		"\"Reasonix Studio.exe\",\"1234\",\"Console\",\"100 K\"\r\n" +
		"\"node.exe\",\"5678\",\"Console\",\"200 K\"\r\n" +
		"\"bad, name.exe\",\"not-a-pid\",\"Console\",\"0 K\"\r\n"
	ids := parseTasklistPIDs(out)
	if !ids[1234] || !ids[5678] || len(ids) != 2 {
		t.Fatalf("parseTasklistPIDs = %v, want {1234,5678}", ids)
	}
}
