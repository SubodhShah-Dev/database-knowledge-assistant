import { pool } from '../db';

export async function writeSecurityAudit(event: {
  actorUserId?: string | null;
  eventType: string;
  resourceType?: string;
  resourceId?: string;
  outcome: 'success' | 'denied' | 'failure';
  requestId?: string;
}) {
  try {
    await pool.query(
      `INSERT INTO security_audit_events
        (actor_user_id, event_type, resource_type, resource_id, outcome, request_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [event.actorUserId ?? null, event.eventType.slice(0, 80), event.resourceType?.slice(0, 80) ?? null,
        event.resourceId?.slice(0, 128) ?? null, event.outcome, event.requestId ?? null]
    );
  } catch (error) {
    // Audit storage must not change the outcome of the user's request.
    console.error('Security audit write failed', (error as { code?: string })?.code ?? 'unknown');
  }
}
