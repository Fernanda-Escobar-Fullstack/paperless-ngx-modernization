$ErrorActionPreference = 'Stop'

docker compose run --rm paperless-user-provisioner-bootstrap
if ($LASTEXITCODE -ne 0) {
  throw "Could not bootstrap the Paperless user-provisioner service account."
}
