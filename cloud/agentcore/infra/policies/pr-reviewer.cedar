// Substitute deployment ARNs and match the gateway target's registered tool names.
permit (
  principal is AgentCore::IamEntity,
  action in [
    AgentCore::Action::"Factory___knowledge_index_read",
    AgentCore::Action::"Factory___knowledge_graph_impact",
    AgentCore::Action::"Factory___factory_db_dependencies",
    AgentCore::Action::"Factory___agentkit_rules",
    AgentCore::Action::"Factory___agentkit_playbook",
    AgentCore::Action::"Factory___pr_evidence_context"
  ],
  resource == AgentCore::Gateway::"${GATEWAY_ARN}"
) when { principal.id == "${PR_REVIEWER_PRINCIPAL_ARN}" };
