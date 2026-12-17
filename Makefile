KIT = cargo run --quiet --
REPOS ?= ../vfnv ../vpercent-encoding ../vslab
OUT ?= reports/dashboard

.PHONY: check-ext test-tools dashboard
check-ext:
	$(KIT) --repo verikit-ext test
	$(KIT) --repo verikit-ext verify

test-tools:
	cargo test --offline

dashboard:
	$(KIT) dashboard --repos $(REPOS) --out "$(OUT)"
