# Deployment Notes

## Prerequisites

- Ensure you have helm v3 client installed.

```sh
$ helm version
version.BuildInfo{Version:"v3.0.1", GitCommit:"7c22ef9ce89e0ebeb7125ba2ebf7d421f3e82ffa", GitTreeState:"clean", GoVersion:"go1.13.4"}
```

- Ensure a TLS cert for your intended hostname is configured and ready, see section below.

### Useful helm (v3) commands:

__Test chart template rendering:__

This will out the fully rendered kubernetes resources in raw yaml.

```sh
helm template [path to chart] --values=values-dev.yaml
```

__List releases:__

```sh
helm --namespace [namespace] list
```

__List current and previously installed application versions:__

```sh
helm --namespace [namespace] history [release name]
```

__Rollback to previous version:__

```sh
helm --namespace [namespace] rollback [release name] [revision number] --wait
```

Note: replace _revision number_ with one from listed in the `history` command)

__Example deploy command:__

The following example is `--dry-run` mode - which will allow for testing. Github actions normally runs this command with actual secret values (from AWS secret manager), and also updated the chart's application version to match the release version:

```sh
helm upgrade [release name] [path to chart]. \
  --install --wait --force --reset-values --timeout 5m --history-max 10 \
  --dry-run \
  --namespace [namespace] \
  --values values-dev.yaml \
  --values example-secrets.yaml
```

### Ingress TLS certificate

Ensure a certificate definition exists in the cloud-platform-environments repo under the relevant namespaces folder:

e.g.

```sh
cloud-platform-environments/namespaces/live-1.cloud-platform.service.justice.gov.uk/[INSERT NAMESPACE NAME]/05-certificate.yaml
```

Ensure the certificate is created and ready for use.

The name of the kubernetes secret where the certificate is stored is used as a value to the helm chart - this is used to configure the ingress.

### IP allow-list for restricted routes

Only the routes in `generic-service.ingress.unrestricted_paths` (the external user pages, sign in/out, health and static
files; the menu `/` is also open) are reachable from any IP. Everything else is default-deny: it is only reachable from the
IPs and CIDR ranges in the per-environment allow-list. This is separate from the user allow-list feature
(`MANAGE_USER_ALLOW_LIST_*`).

It is enforced twice, from one list:

1. **ModSecurity rule (id 800004)** in `modsecurity_snippet`: the ingress returns a plain 403. It is only rendered when
   the environment has an IP allow-list (below).
2. **App guard** (`ipAllowListMiddleware`): shows a 403 page and hides the menu tiles that need an allowed IP. It is off
   unless `RESTRICTED_ROUTES_ENABLED` is `"true"`, and fails at startup if enabled with an empty or invalid list.

The IPs come from the central groups in
[`hmpps-ip-allowlists`](https://github.com/ministryofjustice/hmpps-ip-allowlists) (`ip-allowlist-groups.yaml`), the same
mechanism `hmpps-auth` uses. The deploy workflow injects them as `generic-service.allowlist_groups`. Name the groups
once per environment in `values-<env>.yaml` under `allowlist_envs`:

```yaml
generic-service:
  allowlist_envs:
    RESTRICTED_ROUTES_IP_ALLOW_LIST:
      groups:
        - digital_staff_and_mojo
        - prisons
        - moj_cloud_platform
      # optional custom entries, each one IP or CIDR range:
      # my-office: 203.0.113.5/32
```

The chart turns this into the app's `RESTRICTED_ROUTES_IP_ALLOW_LIST` env var and the ModSecurity rule reads the same
block, so the two always match (do not also set the env var by hand). The block is not in the base values, so an
environment opts in by adding it. A change to a central group reaches this app on its next deploy.

Local `helm template` and `helm lint` do not have `allowlist_groups`, so the env var is empty and no rule is rendered.
To see the real list, add the central file as an extra values file, for example
`helm template . -f values-dev.yaml -f ip-allowlist-groups.yaml`. An unknown group name fails the render when the
groups are supplied.

Roll out one environment at a time, dev first:

1. Add the block above and `ingress.restricted_routes_action: pass` (log-only dry run, app guard still off). Check the
   ModSecurity log for requests that would have been blocked (dev and stage have `modsecurity_audit_enabled`).
2. Remove the `pass` override so the ingress rule denies.
3. Check the deployed `RESTRICTED_ROUTES_IP_ALLOW_LIST` env var is not empty, then add
   `RESTRICTED_ROUTES_ENABLED: "true"` to `env`, once the client IP the app logs for a blocked request is confirmed to
   be the real one (`trust proxy` is `1`).

To exempt another route, mount its router above the guard in `server/routes/index.ts` and add its path prefix to
`unrestricted_paths`; the tests in `server/routes/ipRestrictions*.test.ts` check the two stay in step.
