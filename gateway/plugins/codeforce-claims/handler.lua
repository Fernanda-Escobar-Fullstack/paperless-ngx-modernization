local jwt_parser = require "kong.plugins.jwt.jwt_parser"
local uuid = require("kong.tools.uuid").uuid

local kong = kong
local ngx = ngx

local HEADER = "X-Correlation-ID"

local CodeforceClaims = {
  PRIORITY = 900,
  VERSION = "1.0.0",
}

local function problem(status, code, title, detail)
  local correlation_id = ngx.ctx.codeforce_correlation_id
    or kong.request.get_header(HEADER)
    or uuid()
  return kong.response.exit(status, {
    type = "about:blank",
    title = title,
    status = status,
    detail = detail,
    instance = kong.request.get_path(),
    code = code,
    correlationId = correlation_id,
  }, {
    ["Content-Type"] = "application/problem+json",
    [HEADER] = correlation_id,
  })
end

local function audience_matches(claim, expected)
  if type(claim) == "string" then
    return claim == expected
  end
  if type(claim) == "table" then
    for _, value in ipairs(claim) do
      if value == expected then
        return true
      end
    end
  end
  return false
end

function CodeforceClaims:access(conf)
  local service = kong.router.get_service()
  if not service or not service.name then
    return
  end

  local expected_audience = conf.audiences and conf.audiences[service.name]
  if not expected_audience then
    return
  end

  local token = kong.ctx.shared.authenticated_jwt_token
  if not token then
    return
  end

  local jwt, err = jwt_parser:new(token)
  if err then
    return problem(401, "UNAUTHENTICATED", "Unauthorized", "The access token is invalid.")
  end

  if jwt.claims.iss ~= conf.expected_issuer then
    return problem(401, "UNAUTHENTICATED", "Unauthorized", "The access token issuer is invalid.")
  end

  if not audience_matches(jwt.claims.aud, expected_audience) then
    return problem(
      401,
      "UNAUTHENTICATED",
      "Unauthorized",
      "The access token audience is not valid for this service."
    )
  end

  local required_role = conf.required_roles and conf.required_roles[service.name]
  if required_role then
    local resource_access = jwt.claims.resource_access
    local client_access = type(resource_access) == "table" and resource_access[expected_audience]
    local roles = type(client_access) == "table" and client_access.roles
    local has_role = false
    if type(roles) == "table" then
      for _, role in ipairs(roles) do
        if role == required_role then
          has_role = true
          break
        end
      end
    end
    if not has_role then
      return problem(
        403,
        "FORBIDDEN",
        "Forbidden",
        "The access token does not grant the required role for this operation."
      )
    end
  end

  local iat = jwt.claims.iat
  if type(iat) == "number" and iat > ngx.time() then
    return problem(401, "UNAUTHENTICATED", "Unauthorized", "The access token is not yet valid.")
  end

  -- Identity headers are derived only from the verified Keycloak token.
  -- Overwrite client-supplied values before they reach Paperless or Search.
  if service.name == "paperless" or service.name == "paperless-user-provisioner" or service.name == "search" then
    local username = jwt.claims.preferred_username
    if type(username) ~= "string" or username == "" or #username > 150 or username:find("[%c]") then
      return problem(401, "UNAUTHENTICATED", "Unauthorized", "The access token has no valid Paperless username.")
    end
    if type(jwt.claims.sub) ~= "string" or jwt.claims.sub == "" then
      return problem(401, "UNAUTHENTICATED", "Unauthorized", "The access token has no valid subject.")
    end

    if service.name == "paperless" then
      kong.service.request.set_header("Remote-User", username)
    elseif service.name == "search" then
      kong.service.request.set_header("X-User-Id", username)
      kong.service.request.set_header("X-Authenticated-Username", username)
      kong.service.request.set_header("X-Search-Role", required_role or "")
      -- Search ACL currently expands Paperless group visibility into the member
      -- usernames stored in viewUserIds. Never trust group headers from clients.
      kong.service.request.set_header("X-Groups", "")
      kong.service.request.set_header("X-User-Groups", "")
    else
      kong.service.request.set_header("X-Authenticated-Username", username)
    end
  end
end

return CodeforceClaims
