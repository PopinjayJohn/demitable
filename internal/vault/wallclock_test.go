package vault

import (
	"os"
	"testing"
	"time"
)

// wallClockEnforced reports whether machine-calibrated wall-clock
// bounds fail the build. Shared CI runners (CI=true, set automatically
// by GitHub) have noisy neighbours and -race slows everything ~10x, so
// there the workloads still run and log their numbers, but a slow
// neighbour cannot fail the build. Dev machines enforce: that is where
// the bounds were calibrated.
func wallClockEnforced() bool {
	return os.Getenv("CI") == ""
}

// checkWallClock fails the test when the measured duration exceeds the
// committed bound — unless wall clocks are informational only.
func checkWallClock(t *testing.T, what string, got, bound time.Duration) {
	t.Helper()
	if got <= bound {
		t.Logf("%s: %v <= %v", what, got, bound)
		return
	}
	if !wallClockEnforced() {
		t.Logf("%s: %v exceeds %v (CI runner: informational only)", what, got, bound)
		return
	}
	t.Fatalf("%s: %v exceeds %v", what, got, bound)
}
