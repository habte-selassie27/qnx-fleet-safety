.PHONY: all test target image run bench demo export
all: test
CC ?= cc
ARCH ?= x86_64
PYTHON ?= python3
CPPFLAGS += -Itarget/include
CFLAGS += -std=c11 -O2 -Wall -Wextra -Werror
HEADERS := $(wildcard target/include/*.h)
REPLAY := target/src/core/replay.c host/linux_timer.c
CORE := target/src/core/fleet_core.c target/src/core/contact.c
FLEETCTL := $(PYTHON) host/fleetctl.py

target:
ifeq ($(ARCH),all)
	$(MAKE) -C target ARCH=x86_64
	$(MAKE) -C target ARCH=aarch64le
else
	$(MAKE) -C target ARCH=$(ARCH)
endif

build/linux/fleet-agent: $(REPLAY) $(CORE) $(HEADERS)
	mkdir -p $(@D)
	$(CC) $(CPPFLAGS) $(CFLAGS) $(REPLAY) $(CORE) -lm -o $@

build/linux/test-core: tests/test_core.c $(CORE) target/src/core/fleet_map.c $(HEADERS)
	mkdir -p $(@D)
	$(CC) $(CPPFLAGS) $(CFLAGS) $< $(CORE) target/src/core/fleet_map.c -lm -o $@

build/linux/contact-test: tests/test_contact.c target/src/core/contact.c $(HEADERS)
	mkdir -p $(@D)
	$(CC) $(CPPFLAGS) $(CFLAGS) $< target/src/core/contact.c -lm -o $@

test: build/linux/test-wire build/linux/test-core build/linux/contact-test build/linux/fleet-agent
	build/linux/test-core
	build/linux/test-wire
	build/linux/contact-test
	$(PYTHON) -m unittest discover -s tests

image:
	$(FLEETCTL) image

run:
	$(FLEETCTL) boot

bench:
	$(FLEETCTL) bench $(BENCH_ARGS)

demo: build/linux/fleet-agent
	$(FLEETCTL) demo $(DEMO_ARGS)

export:
	@test -n "$(DEST)" || { echo 'Usage: make export DEST=/path/to/new-repo' >&2; exit 2; }
	$(FLEETCTL) export "$(DEST)"

build/linux/fleet-supervisor: target/src/live/supervisor.c target/src/live/net.c target/src/core/fleet_wire.c $(CORE) target/src/core/fleet_map.c host/linux_timer.c $(HEADERS)
	mkdir -p $(@D)
	$(CC) $(CPPFLAGS) $(CFLAGS) $(filter %.c,$^) -pthread -lm -o $@

.PHONY: live-demo qnx-live-demo qnx-gui-demo qnx-gui-background qnx-gui-foreground qnx-gui-stop
live-demo: build/linux/fleet-supervisor build/linux/fleet-guard
	$(PYTHON) host/fleet_sim.py --bind 127.0.0.1 --port 47100 --sim-port 47101 \
		--guard-port 47102 --sim-guard-port 47103 \
		--local-supervisor build/linux/fleet-supervisor --local-guard build/linux/fleet-guard $(LIVE_ARGS)

qnx-live-demo:
	PYTHON="$(PYTHON)" bash host/qnx_live_demo.sh

qnx-gui-demo: qnx-gui-foreground

qnx-gui-background:
	$(PYTHON) host/fleet_dashboard.py --background

qnx-gui-foreground:
	$(PYTHON) host/fleet_dashboard.py

qnx-gui-stop:
	$(PYTHON) host/fleet_dashboard.py --stop

build/linux/fleet-guard: target/src/live/guard.c target/src/live/net.c $(HEADERS)
	mkdir -p $(@D)
	$(CC) $(CPPFLAGS) $(CFLAGS) $(filter %.c,$^) -o $@

build/linux/test-wire: tests/test_wire.c target/src/core/fleet_wire.c $(CORE) $(HEADERS)
	mkdir -p $(@D)
	$(CC) $(CPPFLAGS) $(CFLAGS) $(filter %.c,$^) -lm -o $@

# React + Three.js operations console. The dashboard serves host/web/dist when it exists and
# otherwise falls back to the dependency-free legacy page (also kept at /legacy).
.PHONY: web web-test
WEB := host/web
$(WEB)/node_modules: $(WEB)/package-lock.json
	cd $(WEB) && npm ci
	touch $@

web: $(WEB)/node_modules
	cd $(WEB) && npm run build

web-test: $(WEB)/node_modules
	cd $(WEB) && npm test && npm run typecheck

# Browser-only replay console for GitHub Pages: recorded QNX runs, no dashboard or QNX target needed.
.PHONY: pages
PAGES := build/pages
pages: $(WEB)/node_modules
	rm -rf $(PAGES)
	cd $(WEB) && VITE_STATIC_REPLAY=1 npx vite build --base ./ --outDir ../../$(PAGES) --emptyOutDir
	$(PYTHON) host/export_replays.py $(PAGES)/replays
	touch $(PAGES)/.nojekyll
