export const KINDS = {
  todoist: { label: 'Todoist', roads: { token: { code: true, reads: ['open tasks in one project'], writes: ['close', 'snooze', 'add'] }, connector: { reads: ['tasks'], writes: ['tasks'] } } },
  jira: { label: 'Jira', roads: { token: { code: true, reads: ['issues by search or key', 'releases, sprints, epics'], writes: ['edit and create issues', 'labels'] }, connector: { reads: ['issues'], writes: ['issues, comments (comments ask first)'] } } },
  asana: { label: 'Asana', roads: { token: { code: true, reads: ['tasks assigned to you'], writes: [] } } },
  slack: { label: 'Slack', roads: { token: { code: true, reads: ['messages to and from you', 'thread context', 'DMs'], writes: [] }, connector: { reads: ['search, channels, threads'], writes: ['drafts (sending asks first)'] } } },
  gmail: { label: 'Gmail', roads: { connector: { reads: ['threads'], writes: ['drafts (never sends)'] } }, manyAccounts: true },
  calendar: { label: 'Google Calendar', roads: { connector: { reads: ['events'], writes: ['events without guests (guests ask first)'] } }, manyAccounts: true },
  drive: { label: 'Google Drive, Docs and Sheets', roads: { connector: { reads: ['files, docs, sheets as text'], writes: ['new docs and files', 'new sheets from rows (cannot change cells in an existing sheet)'] } }, manyAccounts: true },
  granola: { label: 'Granola', roads: { token: { code: true, reads: ['meeting notes'], writes: [] }, connector: { reads: ['meetings, transcripts'], writes: [] } } },
  hubspot: { label: 'HubSpot', roads: { connector: { reads: ['records'], writes: ['records'] } } },
  linear: { label: 'Linear', roads: { connector: { reads: ['issues'], writes: ['issues'] } } },
};

export function checkConnections(connections) {
  const bad = [];
  for (const c of connections || []) {
    const k = KINDS[c.kind], id = c.id || c.kind;
    if (!k) { bad.push(`connection "${id}": Helm has no "${c.kind}" integration yet (a request to core)`); continue; }
    if (!k.roads[c.via || 'connector']) bad.push(`connection "${id}": ${k.label} cannot be reached by ${c.via === 'token' ? 'token' : 'connector'} yet; it works by ${Object.keys(k.roads).join(' or ')}`);
  }
  for (const kind of new Set((connections || []).map(c => c.kind))) {
    const same = connections.filter(c => c.kind === kind);
    if (same.length > 1 && KINDS[kind] && !KINDS[kind].manyAccounts) bad.push(`${KINDS[kind].label}: ${same.length} connections, but Helm reads one ${KINDS[kind].label} account for now`);
  }
  return bad;
}
