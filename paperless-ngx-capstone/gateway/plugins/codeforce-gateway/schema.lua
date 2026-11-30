local typedefs = require "kong.db.schema.typedefs"

return {
  name = "codeforce-gateway",
  fields = {
    { protocols = typedefs.protocols_http },
    { config = {
        type = "record",
        fields = {
          {
            header_name = {
              type = "string",
              default = "X-Correlation-ID",
            },
          },
        },
      },
    },
  },
}
