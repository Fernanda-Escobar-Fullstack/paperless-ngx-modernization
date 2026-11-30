#!/usr/bin/env bash
set -Eeuo pipefail

required_variables=(
  KEYCLOAK_INTERNAL_URL
  KEYCLOAK_REALM
  KEYCLOAK_ADMIN_USERNAME
  KEYCLOAK_ADMIN_PASSWORD
  KEYCLOAK_PERMANENT_ADMIN_USERNAME
  KEYCLOAK_OCR_SERVICE_CLIENT_SECRET
  KEYCLOAK_SEARCH_SERVICE_CLIENT_SECRET
  KEYCLOAK_ACL_CLIENT_SECRET
  KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET
)

for variable_name in "${required_variables[@]}"; do
  if [[ -z "${!variable_name:-}" ]]; then
    echo "ERROR: ${variable_name} must not be empty." >&2
    exit 1
  fi
done

if [[ "$KEYCLOAK_ADMIN_USERNAME" == "$KEYCLOAK_PERMANENT_ADMIN_USERNAME" ]]; then
  echo "ERROR: The bootstrap and permanent administrators must have different usernames." >&2
  exit 1
fi

kcadm=/opt/keycloak/bin/kcadm.sh
kcadm_config=/tmp/kcadm.config
rm -f "$kcadm_config"

authenticate_admin() {
  local username="$1"
  local password="$KEYCLOAK_ADMIN_PASSWORD"
  if [[ "$username" == "$KEYCLOAK_PERMANENT_ADMIN_USERNAME" ]]; then
    password="${KEYCLOAK_PERMANENT_ADMIN_PASSWORD:-$KEYCLOAK_ADMIN_PASSWORD}"
  fi

  rm -f "$kcadm_config"
  "$kcadm" config credentials \
    --config "$kcadm_config" \
    --server "$KEYCLOAK_INTERNAL_URL" \
    --realm master \
    --user "$username" \
    --password "$password" >/dev/null 2>&1
}

permanent_admin_is_ready() {
  authenticate_admin "$KEYCLOAK_PERMANENT_ADMIN_USERNAME" &&
    "$kcadm" get realms --config "$kcadm_config" --fields realm >/dev/null 2>&1
}

authenticated=false
authenticated_as=""
for ((attempt = 1; attempt <= 60; attempt++)); do
  if permanent_admin_is_ready; then
    authenticated=true
    authenticated_as="permanent"
    break
  fi

  if authenticate_admin "$KEYCLOAK_ADMIN_USERNAME"; then
    authenticated=true
    authenticated_as="bootstrap"
    break
  fi

  echo "Waiting for Keycloak to become ready ($attempt/60)..."
  sleep 2
done

if [[ "$authenticated" != true ]]; then
  echo "ERROR: Keycloak did not become ready after 120 seconds." >&2
  exit 1
fi

configure_permanent_admin() {
  local username="$KEYCLOAK_PERMANENT_ADMIN_USERNAME"
  local user_id

  user_id="$("$kcadm" get users \
    --config "$kcadm_config" \
    -r master \
    -q "username=$username" \
    -q exact=true \
    --fields id \
    --format csv \
    --noquotes)"

  if [[ -z "$user_id" ]]; then
    "$kcadm" create users \
      --config "$kcadm_config" \
      -r master \
      --set "username=$username" \
      --set enabled=true \
      --set firstName=Paperless \
      --set 'lastName=Administrator' \
      --set 'requiredActions=[]' >/dev/null

    user_id="$("$kcadm" get users \
      --config "$kcadm_config" \
      -r master \
      -q "username=$username" \
      -q exact=true \
      --fields id \
      --format csv \
      --noquotes)"
  fi

  if [[ -z "$user_id" ]]; then
    echo "ERROR: Keycloak did not return an id for permanent administrator '$username'." >&2
    exit 1
  fi

  "$kcadm" update "users/$user_id" \
    --config "$kcadm_config" \
    -r master \
    --set enabled=true \
    --set firstName=Paperless \
    --set 'lastName=Administrator' \
    --set 'requiredActions=[]' >/dev/null

  "$kcadm" update "users/$user_id/reset-password" \
    --config "$kcadm_config" \
    -r master \
    --set type=password \
    --set "value=${KEYCLOAK_PERMANENT_ADMIN_PASSWORD:-$KEYCLOAK_ADMIN_PASSWORD}" \
    --set temporary=false \
    -n

  "$kcadm" add-roles \
    --config "$kcadm_config" \
    -r master \
    --uusername "$username" \
    --rolename admin >/dev/null

  if ! authenticate_admin "$username"; then
    echo "ERROR: The permanent administrator was created but could not authenticate." >&2
    exit 1
  fi

  if ! "$kcadm" get realms --config "$kcadm_config" --fields realm >/dev/null 2>&1; then
    echo "ERROR: The permanent administrator authenticated but lacks administrative access." >&2
    exit 1
  fi

  echo "Configured and verified permanent administrator: $username"
}

remove_bootstrap_admin() {
  local user_id

  user_id="$("$kcadm" get users \
    --config "$kcadm_config" \
    -r master \
    -q "username=$KEYCLOAK_ADMIN_USERNAME" \
    -q exact=true \
    --fields id \
    --format csv \
    --noquotes)"

  if [[ -n "$user_id" ]]; then
    "$kcadm" delete "users/$user_id" \
      --config "$kcadm_config" \
      -r master >/dev/null
    echo "Removed temporary bootstrap administrator: $KEYCLOAK_ADMIN_USERNAME"
  fi
}

if [[ "$authenticated_as" == "bootstrap" ]]; then
  configure_permanent_admin
  remove_bootstrap_admin
else
  echo "Permanent administrator is already configured: $KEYCLOAK_PERMANENT_ADMIN_USERNAME"
fi

realm_display_name="CodeForce - Paperless-ngx"
keycloak_ui_origin="${KEYCLOAK_UI_ORIGIN:-http://localhost:5173}"
if [[ ! "$keycloak_ui_origin" =~ ^https?://[^/]+$ || "$keycloak_ui_origin" == *\** ]]; then
  echo "ERROR: KEYCLOAK_UI_ORIGIN must be an exact origin without a path or wildcard." >&2
  exit 1
fi
"$kcadm" update "realms/$KEYCLOAK_REALM" \
  --config "$kcadm_config" \
  --set "displayName=$realm_display_name" \
  --set registrationAllowed=true \
  --set bruteForceProtected=true \
  --set failureFactor=5 \
  --set waitIncrementSeconds=60 \
  --set maxFailureWaitSeconds=900 \
  --set 'passwordPolicy=length(12) and digits(1) and upperCase(1) and lowerCase(1)' \
  --set accessTokenLifespan=300 \
  --set defaultSignatureAlgorithm=RS256 >/dev/null

ensure_client() {
  local client_identifier="$1"
  local display_name="$2"
  local description="$3"
  local bearer_only="$4"
  local service_account_enabled="$5"
  local full_scope_allowed="$6"
  local client_uuid

  client_uuid="$("$kcadm" get clients \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    -q "clientId=$client_identifier" \
    --fields id \
    --format csv \
    --noquotes)"

  if [[ -z "$client_uuid" ]]; then
    "$kcadm" create clients \
      --config "$kcadm_config" \
      -r "$KEYCLOAK_REALM" \
      --set "clientId=$client_identifier" \
      --set "name=$display_name" \
      --set "description=$description" \
      --set enabled=true \
      --set protocol=openid-connect \
      --set publicClient=false \
      --set "bearerOnly=$bearer_only" \
      --set standardFlowEnabled=false \
      --set implicitFlowEnabled=false \
      --set directAccessGrantsEnabled=false \
      --set "serviceAccountsEnabled=$service_account_enabled" \
      --set "fullScopeAllowed=$full_scope_allowed" >/dev/null

    client_uuid="$("$kcadm" get clients \
      --config "$kcadm_config" \
      -r "$KEYCLOAK_REALM" \
      -q "clientId=$client_identifier" \
      --fields id \
      --format csv \
      --noquotes)"
  fi

  if [[ -z "$client_uuid" ]]; then
    echo "ERROR: Could not provision Keycloak client '$client_identifier'." >&2
    exit 1
  fi

  "$kcadm" update "clients/$client_uuid" \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    --set "name=$display_name" \
    --set "description=$description" \
    --set enabled=true \
    --set publicClient=false \
    --set "bearerOnly=$bearer_only" \
    --set standardFlowEnabled=false \
    --set implicitFlowEnabled=false \
    --set directAccessGrantsEnabled=false \
    --set "serviceAccountsEnabled=$service_account_enabled" \
    --set "fullScopeAllowed=$full_scope_allowed" >/dev/null

  printf '%s' "$client_uuid"
}

ensure_ui_client() {
  local client_identifier="codeforce-paperless-ui"
  local client_uuid
  local redirect_uris="[\"$keycloak_ui_origin/\"]"

  client_uuid="$("$kcadm" get clients \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    -q "clientId=$client_identifier" \
    --fields id \
    --format csv \
    --noquotes)"

  if [[ -z "$client_uuid" ]]; then
    "$kcadm" create clients \
      --config "$kcadm_config" \
      -r "$KEYCLOAK_REALM" \
      --set "clientId=$client_identifier" \
      --set "name=CodeForce Paperless UI" \
      --set "description=Public browser client for Paperless UI sign-in with Authorization Code and PKCE" \
      --set enabled=true \
      --set protocol=openid-connect \
      --set publicClient=true \
      --set bearerOnly=false \
      --set standardFlowEnabled=true \
      --set implicitFlowEnabled=false \
      --set directAccessGrantsEnabled=false \
      --set serviceAccountsEnabled=false \
      --set fullScopeAllowed=false \
      --set "redirectUris=$redirect_uris" \
      --set "webOrigins=[\"$keycloak_ui_origin\"]" >/dev/null

    client_uuid="$("$kcadm" get clients \
      --config "$kcadm_config" \
      -r "$KEYCLOAK_REALM" \
      -q "clientId=$client_identifier" \
      --fields id \
      --format csv \
      --noquotes)"
  fi

  if [[ -z "$client_uuid" ]]; then
    echo "ERROR: Could not provision Keycloak client '$client_identifier'." >&2
    exit 1
  fi

  "$kcadm" update "clients/$client_uuid" \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    --set "name=CodeForce Paperless UI" \
    --set "description=Public browser client for Paperless UI sign-in with Authorization Code and PKCE" \
    --set enabled=true \
    --set protocol=openid-connect \
    --set publicClient=true \
    --set bearerOnly=false \
    --set standardFlowEnabled=true \
    --set implicitFlowEnabled=false \
    --set directAccessGrantsEnabled=false \
    --set serviceAccountsEnabled=false \
    --set fullScopeAllowed=false \
    --set "redirectUris=$redirect_uris" \
    --set "webOrigins=[\"$keycloak_ui_origin\"]" >/dev/null

  printf '%s' "$client_uuid"
}

ensure_client_role() {
  local resource_client_id="$1"
  local role_name="$2"
  local description="$3"
  local resource_client_uuid

  resource_client_uuid="$("$kcadm" get clients \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    -q "clientId=$resource_client_id" \
    --fields id \
    --format csv \
    --noquotes)"

  if ! "$kcadm" get "clients/$resource_client_uuid/roles/$role_name" \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" >/dev/null 2>&1; then
    "$kcadm" create "clients/$resource_client_uuid/roles" \
      --config "$kcadm_config" \
      -r "$KEYCLOAK_REALM" \
      --set "name=$role_name" \
      --set "description=$description" >/dev/null
  fi
}

ui_client_uuid="$(ensure_ui_client)"
paperless_api_uuid="$(ensure_client \
  "paperless-api" \
  "CodeForce Paperless API" \
  "Resource audience for the Paperless API protected by Kong" \
  true \
  false \
  false)"

assign_service_role() {
  local service_client_id="$1"
  local resource_client_id="$2"
  local role_name="$3"
  local service_client_uuid
  local resource_client_uuid
  local service_user_id

  service_client_uuid="$("$kcadm" get clients \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    -q "clientId=$service_client_id" \
    --fields id \
    --format csv \
    --noquotes)"
  resource_client_uuid="$("$kcadm" get clients \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    -q "clientId=$resource_client_id" \
    --fields id \
    --format csv \
    --noquotes)"

  service_user_id="$("$kcadm" get "clients/$service_client_uuid/service-account-user" \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    --fields id \
    --format csv \
    --noquotes)"

  if [[ -z "$service_user_id" ]]; then
    echo "ERROR: No service account found for '$service_client_id'." >&2
    exit 1
  fi

  # A client created moments ago may not expose a usable service account yet,
  # so retry briefly before declaring a provisioning failure.
  local attempt
  for attempt in 1 2 3 4 5; do
    if "$kcadm" add-roles \
      --config "$kcadm_config" \
      -r "$KEYCLOAK_REALM" \
      --uid "$service_user_id" \
      --cclientid "$resource_client_id" \
      --rolename "$role_name" >/dev/null 2>&1; then
      return 0
    fi

    if "$kcadm" get "users/$service_user_id/role-mappings/clients/$resource_client_uuid" \
      --config "$kcadm_config" \
      -r "$KEYCLOAK_REALM" \
      --fields name \
      --format csv \
      --noquotes 2>/dev/null | grep -Fxq "$role_name"; then
      return 0
    fi

    echo "Retrying role '$role_name' assignment for '$service_client_id' ($attempt/5)..."
    sleep 2
  done

  echo "ERROR: Could not assign '$role_name' to '$service_client_id'." >&2
  exit 1
}

ensure_audience_mapper() {
  local client_uuid="$1"
  local mapper_name="$2"
  local included_audience="$3"
  local mapper_id=""
  local mapper_rows
  local candidate_id
  local candidate_name

  # Reconcile existing mappers too: a matching name can still have stale config.
  mapper_rows="$("$kcadm" get "clients/$client_uuid/protocol-mappers/models" \
      --config "$kcadm_config" \
      -r "$KEYCLOAK_REALM" \
      --fields id,name \
      --format csv \
      --noquotes)"

  while IFS=, read -r candidate_id candidate_name; do
    if [[ "$candidate_name" == "$mapper_name" ]]; then
      mapper_id="$candidate_id"
      break
    fi
  done <<< "$mapper_rows"

  local operation=(create "clients/$client_uuid/protocol-mappers/models")
  if [[ -n "$mapper_id" ]]; then
    operation=(update "clients/$client_uuid/protocol-mappers/models/$mapper_id")
  fi

  # Ensure the API audience is present in access tokens and excluded from ID tokens.
  "$kcadm" "${operation[@]}" \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    -s "name=$mapper_name" \
    -s protocol=openid-connect \
    -s protocolMapper=oidc-audience-mapper \
    -s 'config."included.client.audience"='"$included_audience" \
    -s 'config."access.token.claim"=true' \
    -s 'config."id.token.claim"=false' >/dev/null
}

ocr_api_uuid="$(ensure_client \
  "ocr-api" \
  "CodeForce Paperless OCR API" \
  "Resource audience and role namespace for OCR" \
  true \
  false \
  false)"
search_api_uuid="$(ensure_client \
  "search-api" \
  "CodeForce Paperless Search API" \
  "Resource audience and role namespace for Search" \
  true \
  false \
  false)"
monitoring_api_uuid="$(ensure_client \
  "monitoring-api" \
  "CodeForce Monitoring API" \
  "Read-only Prometheus query API protected by Kong" \
  true \
  false \
  false)"
ocr_worker_uuid="$(ensure_client \
  "codeforce-paperless-ocr-worker" \
  "CodeForce Paperless OCR Worker" \
  "Service account for OCR service-to-service work" \
  false \
  true \
  true)"
search_indexer_uuid="$(ensure_client \
  "codeforce-paperless-search-indexer" \
  "CodeForce Paperless Search Indexer" \
  "Service account for Search indexing work" \
  false \
  true \
  true)"
ocr_acl_uuid="$(ensure_client \
  "codeforce-paperless-ocr-acl" \
  "CodeForce Paperless OCR ACL" \
  "Service account used by the anti-corruption layer to call the OCR API" \
  false \
  true \
  true)"
user_provisioner_uuid="$(ensure_client \
  "codeforce-paperless-user-provisioner" \
  "CodeForce Paperless User Provisioner" \
  "Service account that provisions least-privilege Paperless permissions for authenticated users" \
  false \
  true \
  false)"

set_client_secret() {
  local client_uuid="$1"
  local secret_variable="$2"
  local secret_value="${!secret_variable}"
  local secret_file
  local escaped_secret

  # Keep service credentials out of process arguments. Escape JSON string
  # characters before writing the request body to a private temporary file.
  if [[ -z "$secret_value" ]]; then
    echo "ERROR: ${secret_variable} must not be empty." >&2
    exit 1
  fi
  escaped_secret="${secret_value//\\/\\\\}"
  escaped_secret="${escaped_secret//\"/\\\"}"
  escaped_secret="${escaped_secret//$'\n'/\\n}"
  escaped_secret="${escaped_secret//$'\r'/\\r}"
  escaped_secret="${escaped_secret//$'\t'/\\t}"

  secret_file="$(mktemp)"
  chmod 600 "$secret_file"
  printf '{"secret":"%s"}\n' "$escaped_secret" > "$secret_file"
  if ! "$kcadm" update "clients/$client_uuid" \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    --file "$secret_file" >/dev/null; then
    # The realm reconciliation can outlive the admin access token. Refresh
    # once and retry this idempotent update before reporting a failure.
    authenticate_admin "$KEYCLOAK_PERMANENT_ADMIN_USERNAME"
  fi
  if ! "$kcadm" update "clients/$client_uuid" \
    --config "$kcadm_config" \
    -r "$KEYCLOAK_REALM" \
    --file "$secret_file" >/dev/null; then
    rm -f "$secret_file"
    echo "ERROR: Could not update the service credential for client '$client_uuid'." >&2
    exit 1
  fi
  rm -f "$secret_file"
}

# Refresh the admin token after reconciling clients and before secret updates.
authenticate_admin "$KEYCLOAK_PERMANENT_ADMIN_USERNAME"
set_client_secret "$ocr_worker_uuid" KEYCLOAK_OCR_SERVICE_CLIENT_SECRET
set_client_secret "$search_indexer_uuid" KEYCLOAK_SEARCH_SERVICE_CLIENT_SECRET
set_client_secret "$ocr_acl_uuid" KEYCLOAK_ACL_CLIENT_SECRET
set_client_secret "$user_provisioner_uuid" KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET

for role in ocr:extract ocr:job-read ocr:job-cancel ocr:admin; do
  ensure_client_role "ocr-api" "$role" "Role defined by the Paperless OCR API contract"
done

for role in search:read search:index-write search:index-delete search:index-read search:admin; do
  ensure_client_role "search-api" "$role" "Role defined by the Paperless Search API contract"
done

ensure_client_role "monitoring-api" "monitoring:read" "Read-only access to operational metrics"

assign_service_role "codeforce-paperless-ocr-worker" "ocr-api" "ocr:extract"
assign_service_role "codeforce-paperless-ocr-acl" "ocr-api" "ocr:extract"
assign_service_role "codeforce-paperless-ocr-acl" "ocr-api" "ocr:job-read"
assign_service_role "codeforce-paperless-search-indexer" "search-api" "search:index-write"
assign_service_role "codeforce-paperless-search-indexer" "search-api" "search:index-delete"

# Scope mappings control which OCR roles appear in UI tokens when fullScopeAllowed=false.
# This does NOT give the roles to any user. Administrators assign them per user.
ensure_ui_ocr_scope() {
  local role_name role_uuid role_json
  local role_items=()
  local roles_file
  for role_name in ocr:extract ocr:job-read; do
    role_uuid="$($kcadm get "clients/$ocr_api_uuid/roles/$role_name" \
      --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
      --fields id --format csv --noquotes)"
    if [[ -z "$role_uuid" ]]; then
      echo "ERROR: Missing OCR role '$role_name'." >&2
      exit 1
    fi
    role_items+=("{\"id\":\"$role_uuid\",\"name\":\"$role_name\"}")
  done
  local IFS=,
  role_json="[${role_items[*]}]"
  roles_file="$(mktemp)"
  chmod 600 "$roles_file"
  printf '%s\n' "$role_json" > "$roles_file"
  if ! "$kcadm" create "clients/$ui_client_uuid/scope-mappings/clients/$ocr_api_uuid" \
      --config "$kcadm_config" -r "$KEYCLOAK_REALM" -f "$roles_file" >/dev/null; then
    rm -f "$roles_file"
    echo "ERROR: Could not configure the UI OCR role scope." >&2
    exit 1
  fi
  rm -f "$roles_file"
}
ensure_ui_ocr_scope

ensure_ui_search_scope() {
  local role_name="search:read"
  local role_uuid
  local roles_file
  local role_json
  role_uuid="$("$kcadm" get "clients/$search_api_uuid/roles/$role_name" \
    --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
    --fields id --format csv --noquotes)"
  if [[ -z "$role_uuid" ]]; then
    echo "ERROR: Missing Search role '$role_name'." >&2
    exit 1
  fi

  role_json="$("$kcadm" get "clients/$ui_client_uuid/scope-mappings/clients/$search_api_uuid" \
    --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
    --fields name --format csv --noquotes)"
  if ! grep -Fqx "$role_name" <<< "$role_json"; then
    roles_file="$(mktemp)"
    chmod 600 "$roles_file"
    printf '[{"id":"%s","name":"%s","clientRole":true,"containerId":"%s"}]\n' \
      "$role_uuid" "$role_name" "$search_api_uuid" > "$roles_file"
    "$kcadm" create "clients/$ui_client_uuid/scope-mappings/clients/$search_api_uuid" \
      --config "$kcadm_config" -r "$KEYCLOAK_REALM" -f "$roles_file" >/dev/null
    rm -f "$roles_file"
  fi
}

ensure_ui_monitoring_scope() {
  local role_name="monitoring:read"
  local role_uuid
  local roles_file
  local mapped_roles

  role_uuid="$("$kcadm" get "clients/$monitoring_api_uuid/roles/$role_name" \
    --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
    --fields id --format csv --noquotes)"
  if [[ -z "$role_uuid" ]]; then
    echo "ERROR: Missing Monitoring role '$role_name'." >&2
    exit 1
  fi

  mapped_roles="$("$kcadm" get "clients/$ui_client_uuid/scope-mappings/clients/$monitoring_api_uuid" \
    --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
    --fields name --format csv --noquotes)"
  if ! grep -Fqx "$role_name" <<< "$mapped_roles"; then
    roles_file="$(mktemp)"
    chmod 600 "$roles_file"
    printf '[{"id":"%s","name":"%s","clientRole":true,"containerId":"%s"}]\n' \
      "$role_uuid" "$role_name" "$monitoring_api_uuid" > "$roles_file"
    "$kcadm" create "clients/$ui_client_uuid/scope-mappings/clients/$monitoring_api_uuid" \
      --config "$kcadm_config" -r "$KEYCLOAK_REALM" -f "$roles_file" >/dev/null
    rm -f "$roles_file"
  fi
}

ensure_default_search_users_group() {
  local group_name="paperless-search-users"
  local group_id=""
  local group_rows
  local group_roles
  local role_uuid
  local roles_file
  local user_rows
  local user_id
  local username
  local memberships
  local default_groups
  local candidate_id
  local candidate_name

  group_rows="$("$kcadm" get groups \
    --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
    -q "search=$group_name" -q exact=true \
    --fields id,name --format csv --noquotes)"
  while IFS=, read -r candidate_id candidate_name; do
    if [[ "$candidate_name" == "$group_name" ]]; then
      group_id="$candidate_id"
      break
    fi
  done <<< "$group_rows"
  if [[ -z "$group_id" ]]; then
    "$kcadm" create groups --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
      --set "name=$group_name" >/dev/null
    group_rows="$("$kcadm" get groups \
      --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
      -q "search=$group_name" -q exact=true \
      --fields id,name --format csv --noquotes)"
    while IFS=, read -r candidate_id candidate_name; do
      if [[ "$candidate_name" == "$group_name" ]]; then
        group_id="$candidate_id"
        break
      fi
    done <<< "$group_rows"
  fi
  if [[ -z "$group_id" ]]; then
    echo "ERROR: Could not provision the default Search users group." >&2
    exit 1
  fi

  group_roles="$("$kcadm" get "groups/$group_id/role-mappings/clients/$search_api_uuid" \
    --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
    --fields name --format csv --noquotes)"
  if ! grep -Fqx "search:read" <<< "$group_roles"; then
    role_uuid="$("$kcadm" get "clients/$search_api_uuid/roles/search:read" \
      --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
      --fields id --format csv --noquotes)"
    roles_file="$(mktemp)"
    chmod 600 "$roles_file"
    printf '[{"id":"%s","name":"search:read","clientRole":true,"containerId":"%s"}]\n' \
      "$role_uuid" "$search_api_uuid" > "$roles_file"
    "$kcadm" create "groups/$group_id/role-mappings/clients/$search_api_uuid" \
      --config "$kcadm_config" -r "$KEYCLOAK_REALM" -f "$roles_file" >/dev/null
    rm -f "$roles_file"
  fi

  default_groups="$("$kcadm" get "realms/$KEYCLOAK_REALM/default-groups" \
    --config "$kcadm_config" --fields id --format csv --noquotes)"
  if ! grep -Fqx "$group_id" <<< "$default_groups"; then
    "$kcadm" update "realms/$KEYCLOAK_REALM/default-groups/$group_id" \
      --config "$kcadm_config" -n >/dev/null
  fi

  # Default groups affect future accounts. Reconcile current human users too;
  # service-account identities are intentionally excluded.
  user_rows="$("$kcadm" get users \
    --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
    -q max=1000 --fields id,username --format csv --noquotes)"
  while IFS=, read -r user_id username; do
    [[ -z "$user_id" || -z "$username" || "$username" == service-account-* ]] && continue
    memberships="$("$kcadm" get "users/$user_id/groups" \
      --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
      --fields id --format csv --noquotes)"
    if ! grep -Fqx "$group_id" <<< "$memberships"; then
      "$kcadm" update "users/$user_id/groups/$group_id" \
        --config "$kcadm_config" -r "$KEYCLOAK_REALM" \
        -s "realm=$KEYCLOAK_REALM" -s "userId=$user_id" -s "groupId=$group_id" -n >/dev/null
    fi
  done <<< "$user_rows"

  echo "Default Search read access is ready for existing and new UI users."
}

ensure_ui_search_scope
ensure_ui_monitoring_scope
ensure_default_search_users_group

# The gateway validates the "aud" claim (ocr-api / search-api). Without an
# audience mapper, a client_credentials token only carries the requesting
# client's own ID, so add the resource client to each service account's tokens.
ensure_audience_mapper "$ocr_worker_uuid" "ocr-api-audience" "ocr-api"
ensure_audience_mapper "$ocr_acl_uuid" "ocr-api-audience" "ocr-api"
ensure_audience_mapper "$search_indexer_uuid" "search-api-audience" "search-api"
ensure_audience_mapper "$ui_client_uuid" "paperless-api-audience" "paperless-api"
ensure_audience_mapper "$ui_client_uuid" "ocr-api-audience" "ocr-api"
ensure_audience_mapper "$ui_client_uuid" "search-api-audience" "search-api"
ensure_audience_mapper "$ui_client_uuid" "monitoring-api-audience" "monitoring-api"
ensure_audience_mapper "$user_provisioner_uuid" "paperless-api-audience" "paperless-api"

rm -f "$kcadm_config"
echo "CodeForce Paperless IAM clients and contract roles are ready in realm '$KEYCLOAK_REALM'."
