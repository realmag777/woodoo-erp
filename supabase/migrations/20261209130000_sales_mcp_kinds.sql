-- Operation kinds of the sales module's MCP tools (stage 7b): a quotation created with its lines
-- in one previewed change set, and a cancellation previewed before it is applied. Both are the
-- module's own kinds, so they may write the order's status (serviceOnly) and its lines.
insert into app.core_operation_kinds (kind, module_id) values ('sales_quotation', 'sales');
insert into app.core_operation_kinds (kind, module_id) values ('sales_cancel', 'sales');
