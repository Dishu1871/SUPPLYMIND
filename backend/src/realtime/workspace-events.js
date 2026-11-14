const subscribersByOrganization = new Map();

function writeEvent(response, eventName, data) {
  if (response.writableEnded || response.destroyed) return false;
  try {
    response.write("event: " + eventName + "\ndata: " + JSON.stringify(data) + "\n\n");
    return true;
  } catch {
    return false;
  }
}

export function subscribeToWorkspaceEvents(organizationId, response) {
  const subscribers = subscribersByOrganization.get(organizationId) || new Set();
  const subscriber = { response };
  subscribers.add(subscriber);
  subscribersByOrganization.set(organizationId, subscribers);

  writeEvent(response, "ready", {});

  return () => {
    subscribers.delete(subscriber);
    if (subscribers.size === 0) subscribersByOrganization.delete(organizationId);
  };
}

export function publishWorkspaceChange(organizationId) {
  const subscribers = subscribersByOrganization.get(organizationId);
  if (!subscribers) return;

  for (const subscriber of subscribers) {
    if (!writeEvent(subscriber.response, "workspace-change", {})) {
      subscribers.delete(subscriber);
    }
  }

  if (subscribers.size === 0) subscribersByOrganization.delete(organizationId);
}

export function closeWorkspaceEventStreams() {
  for (const subscribers of subscribersByOrganization.values()) {
    for (const subscriber of subscribers) {
      if (!subscriber.response.writableEnded) subscriber.response.end();
    }
  }
  subscribersByOrganization.clear();
}
