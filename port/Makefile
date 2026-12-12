CC ?= cc
AR ?= ar
ARCH ?= linux
CFLAGS += -std=c11 -Wall -Wextra -Werror -O2
SRC := $(if $(wildcard src/contact.c),src,../target/src/core)
INCLUDE := $(if $(wildcard include/contact.h),include,../target/include)
TEST := $(if $(wildcard tests/test_contact.c),tests,../tests)
BUILD := build/$(ARCH)
ifeq ($(ARCH),x86_64)
CC = qcc -Vgcc_ntox86_64
AR = ntox86_64-ar
else ifeq ($(ARCH),aarch64le)
CC = qcc -Vgcc_ntoaarch64le
AR = ntoaarch64-ar
else ifneq ($(ARCH),linux)
$(error ARCH must be linux, x86_64, or aarch64le)
endif

.PHONY: all test
all: $(BUILD)/contact-consumer $(BUILD)/contact-test

$(BUILD)/contact.o: $(SRC)/contact.c $(INCLUDE)/contact.h $(INCLUDE)/fleet_config.h
	mkdir -p $(@D)
	$(CC) $(CFLAGS) -I$(INCLUDE) -c $< -o $@

$(BUILD)/libfleet-contact.a: $(BUILD)/contact.o
	$(AR) rcs $@ $<

$(BUILD)/contact-consumer: consumer.c $(BUILD)/libfleet-contact.a
	$(CC) $(CFLAGS) -I$(INCLUDE) $^ -lm -o $@

$(BUILD)/contact-test: $(TEST)/test_contact.c $(BUILD)/libfleet-contact.a
	$(CC) $(CFLAGS) -I$(INCLUDE) $^ -lm -o $@

test: all
	$(BUILD)/contact-consumer
	$(BUILD)/contact-test
