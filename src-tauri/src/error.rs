use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Validation(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("invalid time value: {0}")]
    InvalidTime(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

impl AppError {
    pub fn validation(msg: impl Into<String>) -> Self {
        Self::Validation(msg.into())
    }
    pub fn not_found(msg: impl Into<String>) -> Self {
        Self::NotFound(msg.into())
    }
}

#[derive(Serialize)]
struct ErrorPayload {
    kind: &'static str,
    message: String,
}

impl From<AppError> for tauri::ipc::InvokeError {
    fn from(value: AppError) -> Self {
        let (kind, message) = match &value {
            AppError::Database(_) => ("database", value.to_string()),
            AppError::Json(_) => ("json", value.to_string()),
            AppError::Validation(_) => ("validation", value.to_string()),
            AppError::NotFound(_) => ("not_found", value.to_string()),
            AppError::InvalidTime(_) => ("invalid_time", value.to_string()),
            AppError::Io(_) => ("io", value.to_string()),
        };
        tauri::ipc::InvokeError::from_anyhow(anyhow::anyhow!(
            "{}",
            serde_json::to_string(&ErrorPayload { kind, message })
                .unwrap_or_else(|_| "{\"kind\":\"error\"}".to_string())
        ))
    }
}
