local M = {}
local ns = vim.api.nvim_create_namespace('tmd')

function M.clear(buf)
  if vim.api.nvim_buf_is_valid(buf) then
    vim.diagnostic.reset(ns, buf)
  end
  return vim.NIL
end

function M.show(args)
  local buf, diagnostics = args[1], args[2]
  local result = {}
  for _, d in ipairs(diagnostics) do
    local end_col = d.endCol - 1
    if d.endLine == d.line and end_col < d.col - 1 then
      end_col = d.col - 1
    end
    table.insert(result, {
      lnum = d.line - 1,
      col = d.col - 1,
      end_lnum = d.endLine - 1,
      end_col = end_col,
      severity = d.severity == 'warning' and vim.diagnostic.severity.WARN or vim.diagnostic.severity.ERROR,
      message = d.message,
      code = d.code,
      source = 'tmdspec',
    })
  end
  vim.diagnostic.set(ns, buf, result)
  return vim.NIL
end

return M
