use thiserror::Error;

#[derive(Debug, Error)]
pub enum SparkError {
    #[error("{0}")]
    Message(String),
    #[error(transparent)]
    Sqlite(#[from] rusqlite::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

impl SparkError {
    pub fn msg(text: impl Into<String>) -> Self {
        Self::Message(text.into())
    }
}

impl From<SparkError> for String {
    fn from(value: SparkError) -> Self {
        value.to_string()
    }
}

pub type Result<T> = std::result::Result<T, SparkError>;
