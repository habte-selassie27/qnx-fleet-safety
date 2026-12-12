.PHONY: all check-sdk
.DELETE_ON_ERROR:
ARCH ?= x86_64
QCC ?= qcc
QNX_AR ?= nto$(patsubst aarch64le,aarch64,$(ARCH))-ar
ROOT := ..
BUILD := $(ROOT)/build/$(ARCH)
CPPFLAGS += -Iinclude
CFLAGS += -std=c11 -O2 -Wall -Wextra -Werror
HEADERS := $(wildcard include/*.h)
CORE := src/core/replay.c src/core/fleet_core.c src/qnx/pulse_timer.c
LIBRARY := $(BUILD)/libfleet-contact.a

ifeq ($(filter $(ARCH),x86_64 aarch64le),)
$(error ARCH must be x86_64 or aarch64le)
endif

all: $(BUILD)/fleet-agent $(BUILD)/fleet-supervisor $(BUILD)/fleet-guard \
	$(BUILD)/contact-test $(BUILD)/test-core $(BUILD)/test-wire

check-sdk:
	@command -v "$(QCC)" >/dev/null || { echo 'QNX qcc is missing. Install QNX SDP 8.0 and source qnxsdp-env.sh in Bash.' >&2; exit 1; }
	@command -v "$(QNX_AR)" >/dev/null || { echo 'QNX archiver $(QNX_AR) is missing. Check the SDP installation and environment.' >&2; exit 1; }

$(BUILD)/contact.o: src/core/contact.c $(HEADERS) | check-sdk
	mkdir -p $(BUILD)
	$(QCC) -Vgcc_nto$(ARCH) $(CPPFLAGS) $(CFLAGS) -c $< -o $@

$(LIBRARY): $(BUILD)/contact.o
	$(QNX_AR) rcs $@ $<

$(BUILD)/fleet-agent: $(CORE) $(HEADERS) $(LIBRARY)
	$(QCC) -Vgcc_nto$(ARCH) $(CPPFLAGS) $(CFLAGS) $(CORE) $(LIBRARY) -lm -o $@

$(BUILD)/contact-test: $(ROOT)/tests/test_contact.c $(HEADERS) $(LIBRARY)
	$(QCC) -Vgcc_nto$(ARCH) $(CPPFLAGS) $(CFLAGS) $< $(LIBRARY) -lm -o $@

$(BUILD)/test-core: $(ROOT)/tests/test_core.c src/core/fleet_core.c src/core/fleet_map.c $(HEADERS) $(LIBRARY)
	$(QCC) -Vgcc_nto$(ARCH) $(CPPFLAGS) $(CFLAGS) $(filter %.c %.a,$^) -lm -o $@

$(BUILD)/test-wire: $(ROOT)/tests/test_wire.c src/core/fleet_wire.c src/core/fleet_core.c $(HEADERS) $(LIBRARY)
	$(QCC) -Vgcc_nto$(ARCH) $(CPPFLAGS) $(CFLAGS) $(filter %.c %.a,$^) -lm -o $@

LIVE := src/live/supervisor.c src/live/net.c src/core/fleet_wire.c src/core/fleet_core.c src/core/fleet_map.c src/qnx/pulse_timer.c
$(BUILD)/fleet-supervisor: $(LIVE) $(HEADERS) $(LIBRARY)
	$(QCC) -Vgcc_nto$(ARCH) $(CPPFLAGS) $(CFLAGS) $(LIVE) $(LIBRARY) -lsocket -lm -o $@

GUARD := src/live/guard.c src/live/net.c
$(BUILD)/fleet-guard: $(GUARD) $(HEADERS) | $(LIBRARY)
	$(QCC) -Vgcc_nto$(ARCH) $(CPPFLAGS) $(CFLAGS) $(GUARD) -lsocket -o $@
