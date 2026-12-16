VERSION := $(shell git describe --tags --always 2>/dev/null | sed 's/^studio-//' || echo dev)
BUILD_TIME_UTC := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
GIT_COMMIT := $(shell git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)
LDFLAGS := -s -w \
	-X main.version=$(VERSION) \
	-X main.gitCommit=$(GIT_COMMIT) \
	-X main.buildTimeUTC=$(BUILD_TIME_UTC)
GOEXE := $(shell go env GOEXE)
# One pin for the Makefile and the CI lint job; see .github/workflows/ci.yml.
GOLANGCI_VERSION := $(shell cat .golangci-version)

.PHONY: build vet fmt lint lint-go lint-install lint-cross lint-update coverage-gate coverage-gate-update pricecheck security security-deps security-codeql acp-conformance check test studio-check studio-test sdk-test sdk-test-race hooks cross clean studio

build:
	CGO_ENABLED=0 go build -ldflags "$(LDFLAGS)" -o bin/reasonix$(GOEXE) ./cmd/reasonix
	CGO_ENABLED=0 go build -ldflags "$(LDFLAGS)" -o bin/reasonix-plugin-example$(GOEXE) ./cmd/reasonix-plugin-example

vet:
	go vet ./...

# Build Studio and launch it. The Electron shell is the one this runs: it is a
# real GUI app on every platform without being bundled first, so there is one
# launch path rather than a macOS one and an everywhere-else one.
studio:
	bash desktop/electron/run-studio.sh


fmt:
	gofmt -w .

# Both gates CI runs, at the version CI pins. Skipping golangci-lint locally
# trades a second here for a ten-minute CI round trip: `modernize` findings in
# particular never surface in `go vet`.
lint: lint-go
	go run ./tools/repolint

lint-go:
	@command -v golangci-lint >/dev/null || { echo "golangci-lint not installed; run: make lint-install"; exit 1; }
	@have=$$(golangci-lint version --short 2>/dev/null); want=$$(echo "$(GOLANGCI_VERSION)" | sed 's/^v//'); \
		[ "$$have" = "$$want" ] || echo "warning: local golangci-lint $$have, CI pins $$want (make lint-install)"
	golangci-lint run --timeout=5m ./...

# CGO_ENABLED=0 keeps the install working where a stray clang on PATH shadows
# the toolchain and breaks runtime/cgo.
lint-install:
	CGO_ENABLED=0 go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@$(GOLANGCI_VERSION)

# repolint over what the working tree changed. It exists as a target rather than
# a command to paste because the host recognizes `make check` as a verification
# it can read the result of, while an arbitrary `go run ./tools/...` is an
# unknown program it must assume writes — so only this form can be cited as
# evidence that the standards gate passed.
check:
	go run ./tools/repolint -changed

lint-update:
	go run ./tools/repolint -update

# The paths the project declared sensitive, held to the coverage they already
# have. It runs their tests, so it is its own target rather than part of the
# fast `make lint`. -update records the current numbers; lowering one needs
# -allow-drop, the way widening a repolint budget does.
coverage-gate:
	go run ./tools/covergate

coverage-gate-update:
	go run ./tools/covergate -update

# The vendors publish their rates on pages this reads and compares the table
# against. It reaches the network, so it stays out of lint and out of CI: run it
# before touching a rate and when a vendor announces a change. A page it cannot
# read exits non-zero — unread never counts as agreement.
pricecheck:
	go run ./tools/pricecheck

# Local reproduction of the scanners CI runs. Artifacts land in security/ so a
# run never mixes with a previous one; SECURITY_DIR overrides that location.
# `make security` does everything; the two sub-targets let a quick pass skip
# the multi-minute CodeQL databases.
SECURITY_DIR ?= security
CODEQL ?= codeql

security: security-deps security-codeql

security-deps:
	@mkdir -p $(SECURITY_DIR)
	@command -v govulncheck >/dev/null || { echo "govulncheck not installed: go install golang.org/x/vuln/cmd/govulncheck@latest"; exit 1; }
	govulncheck ./... > $(SECURITY_DIR)/govulncheck-root.txt || true
	(cd desktop && govulncheck ./... > ../$(SECURITY_DIR)/govulncheck-desktop.txt) || true
	(cd sdk/go && govulncheck ./... > ../../$(SECURITY_DIR)/govulncheck-sdk.txt) || true
	(cd desktop/frontend-next && pnpm audit --prod --json --registry=https://registry.npmjs.org > ../../$(SECURITY_DIR)/pnpm-audit.json) || true
	@echo "dependency scan artifacts in $(SECURITY_DIR)/"

security-codeql:
	@mkdir -p $(SECURITY_DIR)
	@command -v $(CODEQL) >/dev/null || { echo "$(CODEQL) not installed; set CODEQL=/path/to/codeql"; exit 1; }
	GOFLAGS=-buildvcs=false $(CODEQL) database create $(SECURITY_DIR)/go-root --language=go --command='go build ./...' --overwrite --threads=0
	$(CODEQL) database analyze $(SECURITY_DIR)/go-root --format=sarif-latest --output=$(SECURITY_DIR)/go-root.sarif --threads=0
	$(CODEQL) database create $(SECURITY_DIR)/js-ts --language=javascript-typescript --overwrite --threads=0
	$(CODEQL) database analyze $(SECURITY_DIR)/js-ts --format=sarif-latest --output=$(SECURITY_DIR)/js-ts.sarif --threads=0
	$(CODEQL) database create $(SECURITY_DIR)/actions --language=actions --overwrite --threads=0
	$(CODEQL) database analyze $(SECURITY_DIR)/actions --format=sarif-latest --output=$(SECURITY_DIR)/actions.sarif --threads=0
	GOFLAGS=-buildvcs=false $(CODEQL) database create $(SECURITY_DIR)/go-desktop --language=go --source-root=desktop --command='go build ./...' --overwrite --threads=0
	$(CODEQL) database analyze $(SECURITY_DIR)/go-desktop --format=sarif-latest --output=$(SECURITY_DIR)/go-desktop.sarif --threads=0
	GOFLAGS=-buildvcs=false $(CODEQL) database create $(SECURITY_DIR)/go-sdk --language=go --source-root=sdk/go --command='go build ./...' --overwrite --threads=0
	$(CODEQL) database analyze $(SECURITY_DIR)/go-sdk --format=sarif-latest --output=$(SECURITY_DIR)/go-sdk.sarif --threads=0
	@echo "CodeQL SARIF artifacts in $(SECURITY_DIR)/"

# Linting one GOOS leaves every //go:build windows and darwin file unchecked.
lint-cross:
	@for t in "linux ." "darwin ." "windows ." "linux desktop" "windows desktop"; do \
		set -- $$t; \
		echo "== golangci-lint GOOS=$$1 ($$2)"; \
		(cd $$2 && GOOS=$$1 golangci-lint run --timeout=5m ./...) || exit 1; \
	done

# Every module, because a nested one is where a red test hides longest: the
# shell's route allowlist sat broken through a release, and `go test ./...` from
# the root cannot see it.
test: studio-test sdk-test
	go test ./...

# Drives `reasonix acp` with the official ACP TypeScript SDK and holds every
# message it writes to the schema that SDK ships. Needs node and network for
# `npm ci`, which runs without install scripts against a lockfile.
acp-conformance: build
	cd tools/acp-conformance && npm ci --ignore-scripts --no-audit --no-fund
	cd tools/acp-conformance && REASONIX_BIN=$(CURDIR)/bin/reasonix$(GOEXE) npm test

# The census scripts import the SPA's TypeScript sources, and the fixture
# verifier runs them as child processes, so the flag has to travel in the
# environment rather than on the command line: a child's argv is not its
# parent's argv. Node 24, which CI pins, runs TypeScript by default and needs
# none of this, so the variable is empty there and the run is the CI run. The
# warnings are silenced because the verifier folds a child's stderr into the
# report it compares, and Node 22's type-stripping notice would land in it.
CENSUS_NODE_ENV := $(shell node -e 'const [a]=process.versions.node.split(".").map(Number); process.stdout.write(a<24?"NODE_OPTIONS=\"--experimental-strip-types --no-warnings\"":"")' 2>/dev/null)

# The Studio SPA's own CI gates in one command. The frontend-next job in
# studio.yml runs exactly these five steps; running them here turns a missing
# translation, a token that does not exist or an undeclared mutation into a
# local failure instead of a CI round trip.
studio-check:
	cd desktop/frontend-next && pnpm typecheck && pnpm test && $(CENSUS_NODE_ENV) pnpm census > /dev/null && $(CENSUS_NODE_ENV) pnpm census:verify && pnpm build

# The shell is a nested module, so the root `test` target never reaches it.
studio-test:
	cd desktop && go test ./...

sdk-test:
	cd sdk/go && go test ./...

sdk-test-race:
	cd sdk/go && go test -race ./...

hooks:
	@git config core.hooksPath .githooks
	@echo "installed: core.hooksPath -> .githooks (pre-push runs go vet)"

cross:
	@mkdir -p dist
	@for p in darwin/amd64 darwin/arm64 linux/amd64 linux/arm64 windows/amd64 windows/arm64; do \
		os=$${p%/*}; arch=$${p#*/}; ext=; [ $$os = windows ] && ext=.exe; \
		echo "build $$os/$$arch"; \
		CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build -ldflags "$(LDFLAGS)" -o dist/reasonix-$$os-$$arch$$ext ./cmd/reasonix; \
	done

clean:
	rm -rf bin dist
