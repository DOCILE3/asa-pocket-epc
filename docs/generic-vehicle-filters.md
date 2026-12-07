# Generic Search vehicle mapping

Mapping version 1 supports the installed ASA Independent v0.09.5 catalogue and illustration companion v8.1. It covers 436 model codes across the 487 catalogue and model pairs in the companion route table.

The private project audit `asa-vehicle-name-mapping-audit.csv` records the original ASA title, catalogue ID, exact model code, catalogue date bounds, classifications, and manufacturer references. Its source joins are `v81_model_route` to `cinfo` and `vinfo` by catalogue and model, and English descriptions by their stored IDs. Manufacturer model lists corroborate explicit splits. Suffix patterns alone are insufficient evidence. The audit has 291 existing ASA-name entries, 123 explicit mapped entries, 71 shared headings, and two partial classification splits.

The deployed `browse/vehicle-name-data-v1.mjs` contains the selector metadata and two additional class-restricted Bravo entries. Each mapped row retains its catalogue identity. The shared Minicab/Bravo entry continues to expose the full catalogue, while the Bravo selector narrows to the documented classes. The remaining shared headings stay selectable using their ASA labels.

The display grouping in `browse/vehicle-name-filters.mjs` places generations and shared names under their parent vehicles. Shared Lancer/Mirage and Galant/Eterna catalogues appear as explicit sub-vehicle choices under both relevant names. The shared choices keep the same catalogue and model scope whichever parent exposes them. Sub Vehicle Name set to Any covers the selected family’s own assignments. Choose a shared sub-vehicle name directly to browse that catalogue.

A selected year intersects the stored catalogue, diagram and part-row ranges. The model list also uses year coverage from that model's original part applications, so the shared catalogue period cannot expose a model in an unsupported year. Classification uses the narrower coverage from applications explicitly coded for that class where available. Unknown bounds stay eligible and an absent coverage override retains the broader catalogue scope. Open catalogue periods offer years through the 2008 source edition. This is year-level catalogue filtering. It cannot resolve a sub-year changeover or confirm chassis-specific fitment. Model Code set to Any lists the matching model catalogues. Choose one to open its illustrations, or choose a specific model code in the filters to enable Classification.

Regenerate the small, derived year index with `node scripts/build-vehicle-year-data.mjs <path-to-ASA_Independent_v0.09.5.sqlite>`. The script reads the database without writing it and publishes only catalogue/model keys, classification codes and year lists.

Changing a filter retains downstream selections that are still available and returns unavailable selections to Any. After the first Browse selection, changes refresh the model list or catalogue in place while the filters remain in view. Clear ends that search and resets the filters.

Release checks against the two read-only SQLite databases covered all 487 linked pairs, catalogue isolation and PNC 01000A for Lancer and Mirage C73A, both generations of Delica Truck in 1994, the 21 explicit Bravo classes for U41V, the shared CB1A route, and the C83A PNC 21060A counts of eight for Any and four each for MNDM and MNGF.
