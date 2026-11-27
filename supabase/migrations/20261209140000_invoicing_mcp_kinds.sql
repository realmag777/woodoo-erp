-- Operation kind of the invoicing module's MCP tool (stage 7b): a draft invoice created from an
-- order, with its lines, in one previewed change set (the module's own kind: it may set the
-- invoice's order, which people never write).
insert into app.core_operation_kinds (kind, module_id) values ('invoicing_from_order', 'invoicing');
