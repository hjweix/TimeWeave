use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use tokio::sync::watch;

use crate::error::AppError;

#[derive(Default)]
pub struct AgentRunRegistry {
    state: Mutex<AgentRunState>,
}

#[derive(Default)]
struct AgentRunState {
    runs: HashMap<String, watch::Sender<bool>>,
    pending_cancellations: HashMap<String, Instant>,
    completed: HashMap<String, Instant>,
}

impl AgentRunRegistry {
    pub fn start(&self, request_id: &str) -> Result<watch::Receiver<bool>, AppError> {
        validate_request_id(request_id)?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| AppError::validation("Agent 请求状态暂不可用"))?;
        if state.runs.contains_key(request_id) || state.completed.contains_key(request_id) {
            return Err(AppError::validation("Agent 请求标识重复"));
        }
        let cancelled_before_start = state.pending_cancellations.remove(request_id).is_some();
        let (sender, receiver) = watch::channel(cancelled_before_start);
        state.runs.insert(request_id.to_string(), sender);
        Ok(receiver)
    }

    pub fn cancel(&self, request_id: &str) -> Result<bool, AppError> {
        validate_request_id(request_id)?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| AppError::validation("Agent 请求状态暂不可用"))?;
        if let Some(sender) = state.runs.get(request_id) {
            let _ = sender.send(true);
            return Ok(true);
        }
        let cutoff = Instant::now() - Duration::from_secs(30);
        state
            .completed
            .retain(|_, finished_at| *finished_at >= cutoff);
        if state.completed.contains_key(request_id) {
            return Ok(false);
        }
        state
            .pending_cancellations
            .retain(|_, inserted_at| *inserted_at >= cutoff);
        if state.pending_cancellations.len() >= 64 {
            if let Some(oldest) = state
                .pending_cancellations
                .iter()
                .min_by_key(|(_, inserted_at)| **inserted_at)
                .map(|(id, _)| id.clone())
            {
                state.pending_cancellations.remove(&oldest);
            }
        }
        state
            .pending_cancellations
            .insert(request_id.to_string(), Instant::now());
        Ok(true)
    }

    pub fn finish(&self, request_id: &str) {
        if let Ok(mut state) = self.state.lock() {
            state.runs.remove(request_id);
            state
                .completed
                .insert(request_id.to_string(), Instant::now());
            if state.completed.len() > 64 {
                if let Some(oldest) = state
                    .completed
                    .iter()
                    .min_by_key(|(_, finished_at)| **finished_at)
                    .map(|(id, _)| id.clone())
                {
                    state.completed.remove(&oldest);
                }
            }
        }
    }
}

fn validate_request_id(request_id: &str) -> Result<(), AppError> {
    if uuid::Uuid::parse_str(request_id).is_err() {
        return Err(AppError::validation("Agent 请求标识无效"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };

    use super::*;

    struct DropSignal(Arc<AtomicBool>);

    impl Drop for DropSignal {
        fn drop(&mut self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }

    #[tokio::test]
    async fn cancelling_a_request_drops_its_in_flight_future_and_cleans_up() {
        let registry = Arc::new(AgentRunRegistry::default());
        let request_id = uuid::Uuid::new_v4().to_string();
        let cancelled = Arc::new(AtomicBool::new(false));
        let run_registry = Arc::clone(&registry);
        let run_cancelled = Arc::clone(&cancelled);
        let dropped = Arc::new(AtomicBool::new(false));
        let in_flight_dropped = Arc::clone(&dropped);
        let run_id = request_id.clone();

        let run = tokio::spawn(async move {
            let mut cancel = run_registry.start(&run_id).unwrap();
            let in_flight = async move {
                let _drop_signal = DropSignal(in_flight_dropped);
                std::future::pending::<()>().await;
            };
            tokio::select! {
                _ = in_flight => panic!("the in-flight model future should not finish"),
                _ = async { let _ = cancel.changed().await; } => {
                    run_cancelled.store(true, Ordering::SeqCst);
                }
            }
            run_registry.finish(&run_id);
        });

        tokio::task::yield_now().await;
        assert!(registry.cancel(&request_id).unwrap());
        run.await.unwrap();
        assert!(cancelled.load(Ordering::SeqCst));
        assert!(dropped.load(Ordering::SeqCst));
        assert!(!registry.cancel(&request_id).unwrap());
    }

    #[test]
    fn rejects_non_uuid_request_ids_and_duplicate_runs() {
        let registry = AgentRunRegistry::default();
        assert!(registry.start("not-a-uuid").is_err());

        let request_id = uuid::Uuid::new_v4().to_string();
        let _receiver = registry.start(&request_id).unwrap();
        assert!(registry.start(&request_id).is_err());
        assert!(registry.cancel(&request_id).unwrap());
        registry.finish(&request_id);
        assert!(!registry.cancel(&request_id).unwrap());
    }

    #[test]
    fn cancellation_before_model_start_is_honored_when_the_run_registers() {
        let registry = AgentRunRegistry::default();
        let request_id = uuid::Uuid::new_v4().to_string();
        assert!(registry.cancel(&request_id).unwrap());
        let receiver = registry.start(&request_id).unwrap();
        assert!(*receiver.borrow());
        registry.finish(&request_id);
    }
}
