export class WorkspaceAuthError extends Error {
  constructor(message = 'Your Google connection expired. Please reconnect.') {
    super(message);
    this.name = 'WorkspaceAuthError';
  }
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface CalendarEventItem {
  id: string;
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  htmlLink?: string;
  location?: string;
}

export interface GmailMessageItem {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
}

async function googleFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    throw new WorkspaceAuthError('Your Google session expired. Tap Reconnect to refresh access.');
  }
  if (!res.ok) {
    let detail = `Google returned HTTP ${res.status}.`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json.error?.message) detail = json.error.message;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }
  return res;
}

export async function fetchDriveFiles(token: string, docsOnly = false): Promise<DriveFileItem[]> {
  const q = docsOnly
    ? "mimeType='application/vnd.google-apps.document' and trashed=false"
    : 'trashed=false';
  const params = new URLSearchParams({
    pageSize: '12',
    orderBy: 'modifiedTime desc',
    q,
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
  });
  const res = await googleFetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, token);
  const json = (await res.json()) as { files?: DriveFileItem[] };
  return Array.isArray(json.files) ? json.files : [];
}

export async function fetchCalendarEvents(token: string): Promise<CalendarEventItem[]> {
  const params = new URLSearchParams({
    maxResults: '10',
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin: new Date().toISOString(),
  });
  const res = await googleFetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    token,
  );
  const json = (await res.json()) as { items?: CalendarEventItem[] };
  return Array.isArray(json.items) ? json.items : [];
}

export async function createCalendarEvent(
  token: string,
  input: { summary: string; startIso: string; endIso: string; description?: string },
): Promise<CalendarEventItem> {
  const res = await googleFetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', token, {
    method: 'POST',
    body: JSON.stringify({
      summary: input.summary,
      description: input.description || '',
      start: { dateTime: input.startIso },
      end: { dateTime: input.endIso },
    }),
  });
  return (await res.json()) as CalendarEventItem;
}

export async function deleteCalendarEvent(token: string, eventId: string): Promise<void> {
  await googleFetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    token,
    { method: 'DELETE' },
  );
}

export async function fetchGmailMessages(token: string): Promise<GmailMessageItem[]> {
  const listRes = await googleFetch(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=8',
    token,
  );
  const listJson = (await listRes.json()) as { messages?: Array<{ id: string }> };
  const ids = (listJson.messages || []).map((m) => m.id).slice(0, 8);
  if (ids.length === 0) return [];

  const details = await Promise.all(
    ids.map(async (id): Promise<GmailMessageItem | null> => {
      try {
        const params = new URLSearchParams({ format: 'metadata' });
        params.append('metadataHeaders', 'Subject');
        params.append('metadataHeaders', 'From');
        params.append('metadataHeaders', 'Date');
        const msgRes = await googleFetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?${params.toString()}`,
          token,
        );
        const msg = (await msgRes.json()) as {
          id?: string;
          snippet?: string;
          payload?: { headers?: Array<{ name?: string; value?: string }> };
        };
        const headers = msg.payload?.headers || [];
        const getHeader = (name: string) =>
          headers.find((h) => (h.name || '').toLowerCase() === name.toLowerCase())?.value || '';
        return {
          id: msg.id || id,
          subject: getHeader('Subject') || '(No subject)',
          from: getHeader('From') || 'Unknown sender',
          date: getHeader('Date') || '',
          snippet: msg.snippet || '',
        };
      } catch (err) {
        if (err instanceof WorkspaceAuthError) throw err;
        return null;
      }
    }),
  );

  return details.filter((item): item is GmailMessageItem => item !== null);
}
