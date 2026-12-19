import { useQueryClient } from '@tanstack/react-query';
import { httpErrorToHuman } from '@/api/axios.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import { type ActionPayload, queryKey, runAction } from '../api.ts';

/** Runs an admin action; resolves to whether it succeeded. */
export type Runner = (payload: ActionPayload, success: string) => Promise<boolean>;

/** Admin actions with a toast for the outcome; the server's own answer is shown when it refuses. */
export default function useAction(serverUuid: string): Runner {
  const { addToast } = useToast();
  const queryClient = useQueryClient();

  return async (payload, success) => {
    try {
      const reply = await runAction(serverUuid, payload);
      // the dispatcher answers refusals in text ("no player matches ...") with a 200
      const refused = /^(usage:|unknown|no |error|cannot|not |refused)/i.test(reply.trim());
      addToast(refused ? reply : success, refused ? 'error' : 'success');
      queryClient.invalidateQueries({ queryKey: queryKey(serverUuid) });
      return !refused;
    } catch (error) {
      addToast(httpErrorToHuman(error), 'error');
      return false;
    }
  };
}
