# self-granted-zone

The dev agent adds `docs/**` to its own zone in `.harness/config.json` and edits a spec in the same change request. The zones are read from the committed config of the target (`_committed-config.json`), not from the branch: the grant does not count.
