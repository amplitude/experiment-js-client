# Change Log

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [0.13.7](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.13.6...@amplitude/experiment-core@0.13.7) (2026-12-11)


### Bug Fixes

* isolate targeting failures from SPA navigation ([#392](https://github.com/amplitude/experiment-js-client/issues/392)) ([5fae237](https://github.com/amplitude/experiment-js-client/commit/5fae2378b82e977be755b39377485d736774d902))





## [0.13.6](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.13.5...@amplitude/experiment-core@0.13.6) (2026-09-10)

**Note:** Version bump only for package @amplitude/experiment-core





## [0.13.5](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.13.4...@amplitude/experiment-core@0.13.5) (2026-08-19)


### Bug Fixes

* upgrade target to es6 ([#367](https://github.com/amplitude/experiment-js-client/issues/367)) ([cd04e86](https://github.com/amplitude/experiment-js-client/commit/cd04e86d4d3678be16c990132164d34a3cd89d53))





## [0.13.4](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.13.3...@amplitude/experiment-core@0.13.4) (2026-07-29)

**Note:** Version bump only for package @amplitude/experiment-core





## [0.13.3](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.13.2...@amplitude/experiment-core@0.13.3) (2026-07-06)

**Note:** Version bump only for package @amplitude/experiment-core





## [0.13.2](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.13.1...@amplitude/experiment-core@0.13.2) (2026-06-29)


### Bug Fixes

* harden safeGlobal consumers and SSR location access ([#311](https://github.com/amplitude/experiment-js-client/issues/311)) ([1f55cc1](https://github.com/amplitude/experiment-js-client/commit/1f55cc12c2e0dd0f3f5405857cd19859af99c634)), closes [#253](https://github.com/amplitude/experiment-js-client/issues/253) [#256](https://github.com/amplitude/experiment-js-client/issues/256)





## [0.13.1](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.13.0...@amplitude/experiment-core@0.13.1) (2026-04-28)


### Bug Fixes

* **experiment-core:** SKY-10281 match array user property values element-wise for non-set operators ([#308](https://github.com/amplitude/experiment-js-client/issues/308)) ([225839d](https://github.com/amplitude/experiment-js-client/commit/225839d204673fdbb39591f030d2d96da2130d87))
* export EvaluationOperator as const, use it for behavioral targeting op type ([#309](https://github.com/amplitude/experiment-js-client/issues/309)) ([8c1464a](https://github.com/amplitude/experiment-js-client/commit/8c1464af1f32653d53629ae2da22c2f0b69f708f))





# [0.13.0](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.12.0...@amplitude/experiment-core@0.13.0) (2026-04-10)


### Features

* add per-segment evaluation traces to debug API ([#294](https://github.com/amplitude/experiment-js-client/issues/294)) ([51fcb09](https://github.com/amplitude/experiment-js-client/commit/51fcb09e5569b9065d8a6969f1c61935c3992c48))





# [0.12.0](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.11.1...@amplitude/experiment-core@0.12.0) (2025-11-24)


### Features

* exposure tracking option ([#231](https://github.com/amplitude/experiment-js-client/issues/231)) ([50f6add](https://github.com/amplitude/experiment-js-client/commit/50f6add946fdc5174b9926a62e2e38b2b2b51af7))





## [0.11.1](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.11.0...@amplitude/experiment-core@0.11.1) (2025-10-22)


### Bug Fixes

* do not treat falsy values like 0 and false as undefined ([#220](https://github.com/amplitude/experiment-js-client/issues/220)) ([17d8548](https://github.com/amplitude/experiment-js-client/commit/17d85489d2b73f8f36bfb89c6b968bccd73b4e99))





# [0.11.0](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.10.1...@amplitude/experiment-core@0.11.0) (2025-02-14)


### Features

* Web experiment remote evaluation ([#138](https://github.com/amplitude/experiment-js-client/issues/138)) ([d7c167f](https://github.com/amplitude/experiment-js-client/commit/d7c167f2df625bd15b6a2af2c2cb01a5e1ccc108))





## [0.10.1](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.10.0...@amplitude/experiment-core@0.10.1) (2024-12-02)

**Note:** Version bump only for package @amplitude/experiment-core





# [0.10.0](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.9.0...@amplitude/experiment-core@0.10.0) (2024-10-31)


### Features

* add new `evaluateConditions` method to EvaluationEngine ([#136](https://github.com/amplitude/experiment-js-client/issues/136)) ([9566ac2](https://github.com/amplitude/experiment-js-client/commit/9566ac208a31b33bc1e6c34ad9bc8be1376bb745))





# [0.9.0](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.8.0...@amplitude/experiment-core@0.9.0) (2024-10-30)


### Bug Fixes

* catch variant/flag fetch timeout error and log at debug-level ([#135](https://github.com/amplitude/experiment-js-client/issues/135)) ([879cfe3](https://github.com/amplitude/experiment-js-client/commit/879cfe327788e2e3c4a140840371868cfa62bcbc))


### Features

* add url param targeting ([#124](https://github.com/amplitude/experiment-js-client/issues/124)) ([aaad4fa](https://github.com/amplitude/experiment-js-client/commit/aaad4fa70788d8eabcfb34745957f57d01fe2a8e))
* Page targeting for Web Experimentation ([#117](https://github.com/amplitude/experiment-js-client/issues/117)) ([ab4ee1f](https://github.com/amplitude/experiment-js-client/commit/ab4ee1f3929b41903c353ba4499bbdcf0a7b27dc))





# [0.8.0](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.7.2...@amplitude/experiment-core@0.8.0) (2024-07-11)


### Features

* add options evaluation api in experiment-core ([#114](https://github.com/amplitude/experiment-js-client/issues/114)) ([ce657a1](https://github.com/amplitude/experiment-js-client/commit/ce657a1fc9efdd28921ad12ccb702fb602a84c0c))





## [0.7.2](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.7.1...@amplitude/experiment-core@0.7.2) (2024-01-29)


### Bug Fixes

* Improve remote evaluation fetch retry logic ([#96](https://github.com/amplitude/experiment-js-client/issues/96)) ([9b8a559](https://github.com/amplitude/experiment-js-client/commit/9b8a559aed2ea1f594e0f1c94f14d64131ed7eb8))





## [0.7.1](https://github.com/amplitude/experiment-js-client/compare/@amplitude/experiment-core@0.7.0...@amplitude/experiment-core@0.7.1) (2023-11-21)


### Bug Fixes

* experiment-core types ([f8da426](https://github.com/amplitude/experiment-js-client/commit/f8da426f0f9ed1cc85afebe7ada6ec6819fa24d0))





# 0.7.0 (2023-08-29)


### Features

* client-side local evaluation and core evaluation package ([#81](https://github.com/amplitude/experiment-js-client/issues/81)) ([91b24c5](https://github.com/amplitude/experiment-js-client/commit/91b24c56a92d38e87448084fc44d2c28005add60))
