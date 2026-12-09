use std::future::{Future, poll_fn};
use std::pin::pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::task::{Poll, Waker};

/// Stops a running request from another command; cancelling drops the request, which closes its
/// connection at once.
#[derive(Debug, Clone, Default)]
pub struct CancelSignal(Arc<CancelState>);

#[derive(Debug, Default)]
struct CancelState {
    is_cancelled: AtomicBool,
    waiting: Mutex<Option<Waker>>,
}

impl CancelSignal {
    pub fn cancel(&self) {
        self.0.is_cancelled.store(true, Ordering::SeqCst);
        if let Some(waker) = self.waiting_slot().take() {
            waker.wake();
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.is_cancelled.load(Ordering::SeqCst)
    }

    fn waiting_slot(&self) -> std::sync::MutexGuard<'_, Option<Waker>> {
        self.0
            .waiting
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

/// The work's result, or `None` when the signal was cancelled first; the work is dropped either way.
pub async fn until_cancelled<F: Future>(signal: &CancelSignal, work: F) -> Option<F::Output> {
    let mut work = pin!(work);
    poll_fn(|context| {
        if signal.is_cancelled() {
            return Poll::Ready(None);
        }
        *signal.waiting_slot() = Some(context.waker().clone());
        // Checked again: a cancel between the first check and storing the waker would wake no one.
        if signal.is_cancelled() {
            return Poll::Ready(None);
        }
        work.as_mut().poll(context).map(Some)
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::future::pending;

    use super::*;

    #[test]
    fn returns_the_result_of_work_that_finishes() {
        let signal = CancelSignal::default();

        let result = tauri::async_runtime::block_on(until_cancelled(&signal, async { 7 }));

        assert_eq!(result, Some(7));
    }

    #[test]
    fn never_starts_work_that_was_cancelled_before_it_ran() {
        let signal = CancelSignal::default();
        signal.cancel();
        let started = Cell::new(false);

        let result = tauri::async_runtime::block_on(until_cancelled(&signal, async {
            started.set(true);
        }));

        assert_eq!(result, None);
        assert!(!started.get());
    }

    #[test]
    fn stops_waiting_work_when_cancelled_from_another_thread() {
        let signal = CancelSignal::default();
        let canceller = signal.clone();

        let stopped = std::thread::scope(|scope| {
            let waiting = scope.spawn(|| {
                tauri::async_runtime::block_on(until_cancelled(&signal, pending::<()>()))
            });
            while !waiting.is_finished() && signal.waiting_slot().is_none() {
                std::thread::yield_now();
            }
            canceller.cancel();
            waiting.join().unwrap()
        });

        assert_eq!(stopped, None);
        assert!(signal.is_cancelled());
    }
}
