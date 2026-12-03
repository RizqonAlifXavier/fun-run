type Env = Record<string, string | undefined>

export function handleTicketsGet(request: Request, env?: Env): Promise<Response>
export function handleTicketsPost(request: Request, env?: Env): Promise<Response>
export function handleAdminOrdersGet(request: Request, env?: Env): Promise<Response>
export function handleAdminOrdersPost(request: Request, env?: Env): Promise<Response>
