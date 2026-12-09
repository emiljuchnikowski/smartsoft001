# Security Policy

## Reporting a Vulnerability

**Please do not open a public issue for security vulnerabilities.**

Report them privately through GitHub instead:

1. Go to the [Security Advisories](../../security/advisories/new) page of this repository.
2. Click "Report a vulnerability".
3. Describe the problem in as much detail as you can.

This covers the repository and the `@smartsoft001/*` packages published from it.

### What to Include

- The package and version affected
- A description of the vulnerability
- Steps to reproduce it
- The potential impact
- A suggested fix, if you have one

### What to Expect

Reports are handled on a best-effort basis. They are read and acknowledged as
soon as possible, and you will be kept informed of progress on a fix. You will
be credited in the advisory unless you prefer to remain anonymous.

## Supported Versions

Only the latest release of the `@smartsoft001/*` packages is supported. Fixes
are not backported.

## Security Analysis

This document outlines the security analysis performed on project dependencies and the actions taken to address vulnerabilities.

### Security Updates Applied

#### ✅ Fixed Vulnerabilities

| Package                       | Previous Version | Updated Version | Severity | CVE/Issue           | Description                                      |
| ----------------------------- | ---------------- | --------------- | -------- | ------------------- | ------------------------------------------------ |
| axios                         | 1.11.0           | 1.12.2          | High     | GHSA-4hjh-wcwx-xvwj | DoS attack through lack of data size check       |
| pnpm                          | 9.15.9           | 10.17.0         | Moderate | GHSA-8cc4-rfj6-fhg4 | MD5 path shortening causes packet path collision |
| esbuild                       | 0.19.12          | 0.25.10         | Moderate | GHSA-67mh-4wv8-2f99 | Development server vulnerability                 |
| verdaccio                     | 6.1.2            | 6.1.6           | Low      | on-headers          | HTTP response header manipulation                |
| @angular-devkit/build-angular | 20.1.0           | 20.3.2          | Low      | vite                | File serving and FS settings vulnerabilities     |

### ⚠️ Known Issues Without Available Fixes

#### xlsx (High Priority - Production Impact)

**Package**: xlsx@0.18.5  
**Severity**: High  
**CVEs**:

- GHSA-4r6h-8v6p-xvw6 (Prototype Pollution) - Score 7.8
- GHSA-5pgg-2g8v-p4x9 (Regular Expression Denial of Service) - Score 7.5

**Status**: No fix available  
**Required Versions**: >= 0.19.3 and >= 0.20.2 (not yet published)  
**Usage**: Critical for Excel export functionality in CRUD operations  
**Files Affected**:

- `packages/crud/shell/nestjs/src/lib/controllers/crud/crud.controller.ts`
- `packages/crud/shell/angular/src/lib/services/crud/crud.service.ts`

**Risk Assessment**:

- Prototype Pollution: Requires ability to control object input to xlsx parsing
- ReDoS: Requires ability to provide malicious regular expression input
- Both require specific attack vectors and are not easily exploitable in normal usage

**Recommendations**:

1. Monitor for xlsx security updates regularly
2. Consider implementing input validation before xlsx processing
3. Evaluate alternative libraries (exceljs, @syncfusion/ej2-excel-export) for future versions
4. Implement rate limiting on export endpoints to mitigate ReDoS impact

#### Development Dependencies (Low Priority)

**Package**: @module-federation/enhanced@0.17.1 (via @nx/angular)  
**Issue**: Depends on vulnerable koa version  
**Severity**: Low (development only)  
**Status**: Will be addressed in future Nx updates

### Security Monitoring

- Run `npm audit` regularly to check for new vulnerabilities
- Monitor security advisories for xlsx specifically
- Update dependencies monthly or when security patches are available
- All security updates should include running the full test suite

### Last Updated

Security analysis last performed: 2025-09-19  
Next review recommended: 2025-10-19 or when xlsx patches become available
