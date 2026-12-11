// Shared public and local MCP schemas.
export const DOCUMENTS_EXECUTION_DEFINITIONS = [
  {
    "name": "documents_run_command",
    "title": "My Documents: Run command",
    "description": "Run user-authorized local commands and scripts with OS user privileges; cwd is relative to Documents (not a sandbox). start returns task_id immediately; status, output (use stdout_next/stderr_next as cursors), cancel or list. Never pass secret values in arguments; use locally configured environment variables. Confirm paid resource operations with the user before executing. Do not retry uncertain starts blindly.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "op": {
          "type": "string",
          "enum": [
            "start",
            "status",
            "output",
            "cancel",
            "list"
          ]
        },
        "command": {
          "type": "string",
          "maxLength": 16000
        },
        "cwd": {
          "type": "string",
          "maxLength": 1024
        },
        "timeout_sec": {
          "type": "integer",
          "minimum": 1,
          "maximum": 86400
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string",
            "maxLength": 8192
          }
        },
        "task_id": {
          "type": "string",
          "maxLength": 64
        },
        "stdout_offset": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "stderr_offset": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        }
      },
      "required": []
    },
    "outputSchema": {
      "type": "object",
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "task_id": {
              "type": "string",
              "maxLength": 64
            },
            "state": {
              "type": "string",
              "enum": [
                "starting",
                "running",
                "completed",
                "failed",
                "cancelled",
                "timed_out"
              ]
            },
            "exit_code": {
              "type": [
                "integer",
                "null"
              ]
            },
            "duration_ms": {
              "type": "integer",
              "minimum": 0,
              "maximum": 9007199254740991
            },
            "pollIntervalMs": {
              "type": "integer",
              "minimum": 0,
              "maximum": 60000
            },
            "progressPercent": {
              "type": "integer",
              "minimum": 0,
              "maximum": 100
            },
            "stdout": {
              "type": "string",
              "maxLength": 24000
            },
            "stderr": {
              "type": "string",
              "maxLength": 24000
            },
            "stdout_next": {
              "type": "integer",
              "minimum": 0,
              "maximum": 9007199254740991
            },
            "stderr_next": {
              "type": "integer",
              "minimum": 0,
              "maximum": 9007199254740991
            },
            "truncated": {
              "type": "boolean"
            }
          },
          "required": [
            "task_id",
            "state",
            "exit_code",
            "duration_ms",
            "pollIntervalMs",
            "progressPercent"
          ]
        },
        {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "tasks": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "task_id": {
                    "type": "string",
                    "maxLength": 64
                  },
                  "state": {
                    "type": "string",
                    "enum": [
                      "starting",
                      "running",
                      "completed",
                      "failed",
                      "cancelled",
                      "timed_out"
                    ]
                  },
                  "exit_code": {
                    "type": [
                      "integer",
                      "null"
                    ]
                  },
                  "duration_ms": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  },
                  "pollIntervalMs": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 60000
                  },
                  "progressPercent": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "stdout": {
                    "type": "string",
                    "maxLength": 24000
                  },
                  "stderr": {
                    "type": "string",
                    "maxLength": 24000
                  },
                  "stdout_next": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  },
                  "stderr_next": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  },
                  "truncated": {
                    "type": "boolean"
                  }
                },
                "required": [
                  "task_id",
                  "state",
                  "exit_code",
                  "duration_ms",
                  "pollIntervalMs",
                  "progressPercent"
                ]
              },
              "maxItems": 100
            }
          },
          "required": [
            "tasks"
          ]
        }
      ]
    },
    "annotations": {
      "readOnlyHint": false,
      "destructiveHint": true,
      "idempotentHint": false,
      "openWorldHint": true
    }
  },
  {
    "name": "documents_http_request",
    "title": "My Documents: HTTP request",
    "description": "Call HTTPS REST/GraphQL APIs from the Local Agent. auth_env maps header names to templates such as Bearer ${RUNPOD_API_KEY}; secrets are resolved locally. Optional cwd selects a Documents-relative .env. No redirects. RunPod mutations require confirmed=true only after explicit user approval of cost/operation. Never put literal secrets in arguments. Do not retry uncertain mutations blindly.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "method": {
          "type": "string",
          "enum": [
            "GET",
            "POST",
            "PUT",
            "PATCH",
            "DELETE"
          ]
        },
        "url": {
          "type": "string",
          "maxLength": 4096
        },
        "headers": {
          "type": "object",
          "additionalProperties": {
            "type": "string",
            "maxLength": 8192
          }
        },
        "body": {
          "type": "string",
          "maxLength": 65536
        },
        "auth_env": {
          "type": "object",
          "additionalProperties": {
            "type": "string",
            "maxLength": 8192
          }
        },
        "cwd": {
          "type": "string",
          "maxLength": 1024
        },
        "timeout_sec": {
          "type": "integer",
          "minimum": 1,
          "maximum": 15
        },
        "confirmed": {
          "type": "boolean"
        }
      },
      "required": [
        "method",
        "url"
      ]
    },
    "outputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "status_code": {
          "type": "integer",
          "minimum": 0,
          "maximum": 599
        },
        "response_headers": {
          "type": "object",
          "additionalProperties": {
            "type": "string",
            "maxLength": 8192
          }
        },
        "body": {
          "type": "string",
          "maxLength": 24000
        },
        "truncated": {
          "type": "boolean"
        }
      },
      "required": [
        "status_code",
        "response_headers",
        "body",
        "truncated"
      ]
    },
    "annotations": {
      "readOnlyHint": false,
      "destructiveHint": true,
      "idempotentHint": false,
      "openWorldHint": true
    }
  }
];
