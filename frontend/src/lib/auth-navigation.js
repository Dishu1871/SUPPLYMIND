const connectionInvitationPathPattern = /^\/(?:retailer|supplier)-invitations\/[A-Za-z0-9_-]{30,100}$/;

export function getConnectionInvitationReturnTo(value) {
  return typeof value === "string" && connectionInvitationPathPattern.test(value)
    ? value
    : null;
}
