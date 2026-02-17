export type ClientErrorClass =
  | 'auth_required'
  | 'not_found'
  | 'validation_or_conflict'
  | 'rate_limited'
  | 'generic_client_error';

export function classifyClientErrorStatus(status: number): ClientErrorClass | null {
  if (status < 400 || status >= 500) return null;
  if (status === 401 || status === 403) return 'auth_required';
  if (status === 404) return 'not_found';
  if (status === 409 || status === 422) return 'validation_or_conflict';
  if (status === 429) return 'rate_limited';
  return 'generic_client_error';
}

export interface HasHttpStatus {
  status: number;
}

export interface PartitionedClientErrors<T extends HasHttpStatus> {
  authRequired: T[];
  notFound: T[];
  validationOrConflict: T[];
  rateLimited: T[];
  genericClient: T[];
}

export function partitionClientErrors<T extends HasHttpStatus>(calls: T[]): PartitionedClientErrors<T> {
  const out: PartitionedClientErrors<T> = {
    authRequired: [],
    notFound: [],
    validationOrConflict: [],
    rateLimited: [],
    genericClient: [],
  };

  for (const call of calls) {
    const cls = classifyClientErrorStatus(call.status);
    if (cls === 'auth_required') out.authRequired.push(call);
    else if (cls === 'not_found') out.notFound.push(call);
    else if (cls === 'validation_or_conflict') out.validationOrConflict.push(call);
    else if (cls === 'rate_limited') out.rateLimited.push(call);
    else if (cls === 'generic_client_error') out.genericClient.push(call);
  }

  return out;
}
