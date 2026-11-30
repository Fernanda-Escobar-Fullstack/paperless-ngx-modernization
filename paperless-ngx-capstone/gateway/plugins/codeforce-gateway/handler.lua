local uuid = require("kong.tools.uuid").uuid

local kong = kong
local ngx = ngx

local HEADER = "X-Correlation-ID"
local CORRELATION_RE = [[^[A-Za-z0-9._:-]+$]]

local CodeforceGateway = {
  PRIORITY = 100002,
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

local function serialize_body(body)
  if type(body) == "table" then
    return require("cjson").encode(body)
  elseif type(body) == "string" then
    return body
  end
  return ""
end

local function classify_kong_error(status, body)
  local serialized = serialize_body(body)
  local lower = serialized:lower()

  if status == 401 then
    if lower:find("exceeds maximum allowed expiration", 1, true) then
      return "UNAUTHENTICATED", "Unauthorized", "The access token lifetime exceeds the maximum allowed."
    end
    if lower:find("token expired", 1, true) then
      return "UNAUTHENTICATED", "Unauthorized", "The access token has expired."
    end
    if lower:find("no credentials found", 1, true)
      or lower:find("invalid signature", 1, true)
      or lower:find("bad token", 1, true)
      or lower:find("invalid algorithm", 1, true)
      or lower:find("unrecognizable token", 1, true)
      or lower:find("multiple tokens", 1, true)
      or lower:find("no mandatory", 1, true)
    then
      return "UNAUTHENTICATED", "Unauthorized", "The access token is invalid."
    end
    if lower:find("unauthorized", 1, true) or serialized == "" or serialized == "{}" then
      return "UNAUTHENTICATED", "Unauthorized", "The access token is missing."
    end
    return "UNAUTHENTICATED", "Unauthorized", "The request is not authenticated."
  end

  if status == 404 then
    return "NOT_FOUND", "Not Found", "The requested route does not exist."
  end

  if status == 502 or status == 503 then
    return "SERVICE_UNAVAILABLE", "Service Unavailable", "The upstream service is unavailable."
  end

  if status == 504 then
    return "SERVICE_UNAVAILABLE", "Service Unavailable", "The upstream service timed out."
  end

  if status == 500 then
    if lower:find("dns", 1, true) or lower:find("resolution", 1, true) then
      return "SERVICE_UNAVAILABLE", "Service Unavailable", "The upstream service is unavailable."
    end
    return "INTERNAL_ERROR", "Internal Server Error", "The gateway encountered an unexpected error."
  end

  if status >= 500 then
    return "INTERNAL_ERROR", "Internal Server Error", "The gateway encountered an unexpected error."
  end

  return "INVALID_REQUEST", "Bad Request", "The gateway rejected the request."
end

function CodeforceGateway:access(conf)
  local header_name = conf.header_name or HEADER
  local value = kong.request.get_header(header_name)
  if value and value ~= "" then
    local length = #value
    if length < 8 or length > 128 or not ngx.re.find(value, CORRELATION_RE, "jo") then
      ngx.ctx.codeforce_correlation_id = uuid()
      kong.service.request.set_header(header_name, ngx.ctx.codeforce_correlation_id)
      return problem(
        400,
        "INVALID_CORRELATION_ID",
        "Bad Request",
        "The X-Correlation-ID header is missing or invalid."
      )
    end
    ngx.ctx.codeforce_correlation_id = value
    return
  end

  local generated = uuid()
  ngx.ctx.codeforce_correlation_id = generated
  kong.service.request.set_header(header_name, generated)
end

function CodeforceGateway:header_filter(conf)
  local header_name = conf.header_name or HEADER
  local correlation_id = ngx.ctx.codeforce_correlation_id
    or kong.request.get_header(header_name)
  if correlation_id and correlation_id ~= "" then
    kong.response.set_header(header_name, correlation_id)
  end

  local status = kong.response.get_status()
  if status < 400 then
    return
  end

  if kong.response.get_source() == "service" then
    return
  end

  ngx.ctx.codeforce_rewrite_error = true
  kong.response.clear_header("Content-Length")
  kong.response.set_header("Content-Type", "application/problem+json")
end

function CodeforceGateway:body_filter(conf)
  if not ngx.ctx.codeforce_rewrite_error then
    return
  end

  local chunk = ngx.arg[1]
  local eof = ngx.arg[2]
  ngx.ctx.codeforce_error_chunks = (ngx.ctx.codeforce_error_chunks or "") .. (chunk or "")
  if not eof then
    ngx.arg[1] = nil
    return
  end

  local raw = ngx.ctx.codeforce_error_chunks or ""
  local cjson = require "cjson.safe"
  local body = cjson.decode(raw)
  if type(body) == "table" and body.code and body.correlationId and body.status then
    ngx.arg[1] = raw
    return
  end

  local status = kong.response.get_status()
  local code, title, detail = classify_kong_error(status, body)
  local correlation_id = ngx.ctx.codeforce_correlation_id
    or kong.request.get_header(conf.header_name or HEADER)
    or uuid()
  ngx.arg[1] = cjson.encode({
    type = "about:blank",
    title = title,
    status = status,
    detail = detail,
    instance = kong.request.get_path(),
    code = code,
    correlationId = correlation_id,
  })
end

return CodeforceGateway
