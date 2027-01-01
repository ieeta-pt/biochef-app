import { Toast } from '@base-ui/react/toast';
import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { focusRingOnDark } from './focus';

export interface ToastOptions {
  title: string;
  body?: string;
  // An error stays until it is closed. Anything else goes after seven seconds, with a tick unless it is a
  // warning.
  kind?: 'info' | 'warning' | 'error';
  action?: { label: string; onClick: () => void };
  // More than one thing to do from the notice. Each closes it.
  actions?: { label: string; onClick: () => void }[];
}

const manager = Toast.createToastManager();

// Shows a notice at the bottom left, next to the bar, and in the builder next to the list of steps. Works from anywhere, inside React or not.
// Every notice is read out politely: with a high priority Base UI hides the
// toast from screen readers, and then nobody could reach the close of an error.
export function toast({ title, body, kind = 'info', action, actions }: ToastOptions): string {
  return manager.add({
    title,
    description: body,
    type: kind,
    timeout: kind === 'error' ? 0 : 7000,
    actionProps: action && { children: action.label, onClick: action.onClick },
    data: { actions: actions ?? [] },
  });
}

// Takes a notice away, as its close button does.
export function closeToast(id: string): void {
  manager.close(id);
}

const actionStyle = `m-0 inline-flex min-h-8 cursor-pointer items-center self-start border-0 bg-transparent p-0 font-sans text-[15px] font-semibold text-toast-accent underline-offset-3 hover:underline ${focusRingOnDark}`;

function ToastList() {
  const { toasts } = Toast.useToastManager();
  // Base UI keeps the older ones on the page, but nobody can close them until there is room.
  return toasts.filter((item) => !item.limited).map((item) => (
    <Toast.Root
      key={item.id}
      toast={item}
      className={`box-border flex w-[392px] max-w-[calc(100vw-48px)] items-start narrow:w-full narrow:max-w-none gap-3 rounded-xl bg-toast py-3.5 pr-2 pl-4 font-sans text-[15px] leading-[22px] text-white shadow-[0_12px_32px_rgba(23,28,27,.24)] ${focusRingOnDark}`}
    >
      {item.type === 'error' || item.type === 'warning' ? (
        <CircleAlert aria-hidden="true" size={20} className="mt-px shrink-0 text-white" />
      ) : (
        <CircleCheck aria-hidden="true" size={20} className="mt-px shrink-0 text-toast-accent" />
      )}
      <Toast.Content className="flex min-w-0 grow flex-col gap-1">
        <Toast.Title className="m-0 text-[15px] leading-[22px] font-semibold" />
        <Toast.Description className="m-0 text-sm leading-5 text-line" />
        {item.actionProps && <Toast.Action className={actionStyle} />}
        {(item.data as { actions?: ToastOptions['actions'] } | undefined)?.actions?.length ? (
          <span className="flex flex-wrap gap-x-4">
            {(item.data as { actions: NonNullable<ToastOptions['actions']> }).actions.map((choice) => (
              <button
                key={choice.label}
                type="button"
                className={actionStyle}
                onClick={() => {
                  manager.close(item.id);
                  choice.onClick();
                }}
              >
                {choice.label}
              </button>
            ))}
          </span>
        ) : null}
      </Toast.Content>
      <Toast.Close
        aria-label="Dismiss"
        className={`m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent p-0 text-line hover:bg-white/10 hover:text-white ${focusRingOnDark}`}
      >
        <X aria-hidden="true" size={20} />
      </Toast.Close>
    </Toast.Root>
  ));
}

// Put once at the top of the app.
export function Toasts() {
  return (
    <Toast.Provider toastManager={manager} limit={3}>
      <Toast.Portal>
        {/* Over a panel or a dialog that is open, on a phone too. */}
        <Toast.Viewport className="fixed bottom-[calc(var(--dock-height,0px)+24px)] left-[calc(var(--bar-width,0px)+var(--list-width,0px)+24px)] z-[60] flex flex-col-reverse gap-2 outline-none narrow:right-4 narrow:bottom-[calc(var(--dock-height,0px)+16px)] narrow:left-4">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
