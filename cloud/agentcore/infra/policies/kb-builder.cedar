permit (
  principal is AgentCore::IamEntity,
  action in [
    AgentCore::Action::"Factory___read_snapshot_head",
    AgentCore::Action::"Factory___ingest_facts",
    AgentCore::Action::"Factory___refresh_wiki"
  ],
  resource == AgentCore::Gateway::"${GATEWAY_ARN}"
) when { principal.id == "${KB_BUILDER_PRINCIPAL_ARN}" };
