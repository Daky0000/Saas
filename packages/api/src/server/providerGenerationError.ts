export class ProviderGenerationError extends Error {
  constructor(message:string,public readonly definitive:boolean,public readonly status?:number,public readonly taskId?:string|null){super(message);}
}

/** A rejected submission is safe to retry; a submitted task with an unknown result is not. */
export function generationFailure(result:{error?:unknown;taskId?:string|null}):ProviderGenerationError {
  const message=String(result.error || 'The provider returned no media');
  const status=Number(message.match(/\bHTTP\s+(\d{3})\b/i)?.[1]) || undefined;
  const definitive=!result.taskId && Boolean(status && status>=400 && status<500 && status!==408);
  const detail=status===401 || status===403
    ? `Media provider rejected generation (${status}): ${message}. Enable image/video generation permissions for the configured provider key, then retry. This rejected request was not charged.`
    : message;
  return new ProviderGenerationError(detail,definitive,status,result.taskId);
}
