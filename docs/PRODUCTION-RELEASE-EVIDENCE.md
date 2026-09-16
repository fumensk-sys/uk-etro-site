# Production release evidence — 20260916-stage12-r1

## Provenance and deployment

- Live source commit: `b5bc61f8a80f9d376a56316f3c79d3746f71cd32`.
- Functional commits: `765443d` (B1), `e5168f4` (B2), `b544159` (B3/B5), `b5bc61f` (320px regression fix).
- Source archive SHA-256: `a85e504061b0f59456ae3951882b3978aa938fba957955bbc1d28c3911663d53`.
- Live: `20260916-stage12-r1` on blue:3001; `current` and Nginx `enabled` resolve to this release.
- Rollback: green:3002 `20260904-stage11`, service and health verified.
- Nginx config SHA-256: `5a24a21e031e4b13d5aeab5c71b2091856ab5b15120dba9801a19f3e4ee4ff1a`; `nginx -t` PASS.
- Database: production migrations unchanged (9 repository / 9 applied / 0 pending); no `db push` or seed.
- ROY coordinator acceptance: `D:\Terre\ROY\roy_uketro_stage12_b4_20260916_083659_d69ca970\ACCEPTANCE.md`, SHA-256 `0acad5af81e93c14d1784b59aae8083890b76f353322e47dd98936e895add40f`.
- The operator-supplied prefix `B38BC3F8...` was not found in the current or preceding related ROY run; it is not represented as verified evidence.

## Live B1-B5 matrix

| Gate | VERIFIED live evidence |
|---|---|
| B1 documents | Real tenant PDF: 167029 bytes, RFC 5987 `filename*`, `%PDF` magic, other tenant denied 403. |
| B2 attachments | Real request image: 148522 bytes, request-scoped URL, `image/*`, other tenant denied 403, staff list access PASS. |
| B3 property | Price `+0.01` and archive transition read back in active/archive lists; exact price and archive state restored; final 8 active / 2 archived. |
| B4 lead conversion | Imported test lead `cmt8sgfpt0000e5wpls0nw28r` -> request `cmu3fwg2e000re5kqxdp5vf8r`, assignedTo `cmt9qz1yz003te55tgcg7qyiq`, `IN_PROGRESS -> REJECTED`, lead retained `PROCESSED`; Lead/Request/audit rows not deleted. |
| B5 filters | Active properties exclude archive, archive contains only archived, active users contain only `isActive=true`; public HTTPS repeat PASS. |

## Regression and cleanup

- 297/297 tests PASS; typecheck PASS; lint 0 errors (6 pre-existing warnings); local and Linux production builds PASS.
- Public HTTPS: live 200 with release id; external ready 404; `/`, `/properties`, `/login`, kanban, documents, reports, admin properties and employee helpdesk PASS.
- Public thumbnail: 200 `image/jpeg`, 28015 bytes.
- Mobile CDP: viewport/client/scroll/body widths all exactly 320; screenshot SHA-256 `a207c1c5f02337840df8184e16b9df408288e9f8b7b010287c66f15358eb41ae`.
- Every temporary acceptance session was deleted and read back as absent. B3 values were restored. B4 business records and audit events were intentionally retained.

## Post-release Nginx hotfix

- Commit `eb92b04` fixes the `/properties/<id>` collision with the static `/properties/` asset location by using `try_files` with an application fallback.
- Installed config: `uketro-20260916-stage12-r1-nginx1.conf`, SHA-256 `f97d5cf4581aae770d4fb3cdd08dc4d9621a8c856296a60d333a4cac6231b1af`; `nginx -t` PASS.
- External readback: `/properties/cmslcfflo0021dfcobmlz16cm` 200 with the expected property content; `/properties/real/hq-1.webp` 200; live release remains `20260916-stage12-r1` on blue and Stage11 green remains the rollback.

## Rollback

Atomically point `/etc/nginx/sites-enabled/uketro.ru` to `/etc/nginx/sites-available/uketro-20260904-stage11.conf`, point `/var/www/uketro-app/current` to `/var/www/uketro-app/releases/20260904-stage11/runtime`, run `nginx -t`, then reload Nginx. Green:3002 health was verified immediately before and after release work.
