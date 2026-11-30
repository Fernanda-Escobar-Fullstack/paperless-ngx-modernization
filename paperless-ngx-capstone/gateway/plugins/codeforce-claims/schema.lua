local typedefs = require "kong.db.schema.typedefs"

return {
  name = "codeforce-claims",
  fields = {
    { protocols = typedefs.protocols_http },
    { config = {
        type = "record",
        fields = {
          {
            expected_issuer = {
              type = "string",
              required = true,
            },
          },
          {
            audiences = {
              type = "map",
              keys = { type = "string" },
              values = { type = "string" },
              default = {
                ocr = "ocr-api",
                search = "search-api",
                paperless = "paperless-api",
                monitoring = "monitoring-api",
              },
            },
          },
          {
            required_roles = {
              type = "map",
              keys = { type = "string" },
              values = { type = "string" },
              default = {
                search = "search:read",
                monitoring = "monitoring:read",
              },
            },
          },
        },
      },
    },
  },
}
