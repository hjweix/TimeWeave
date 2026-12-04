//! Nested transactional boundary shared by UI, recurrence and Agent operations.
//! Every scope rolls back on early return; only explicit commit publishes it.
use crate::error::AppError;
use rusqlite::Connection;
pub struct UnitOfWork<'a> {
    connection: &'a Connection,
    name: String,
    finished: bool,
}
pub fn begin(connection: &Connection) -> Result<UnitOfWork<'_>, AppError> {
    let name = format!("tw_{}", uuid::Uuid::new_v4().simple());
    connection.execute_batch(&format!("SAVEPOINT {name}"))?;
    Ok(UnitOfWork {
        connection,
        name,
        finished: false,
    })
}
impl std::ops::Deref for UnitOfWork<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        self.connection
    }
}
impl UnitOfWork<'_> {
    pub fn commit(mut self) -> Result<(), AppError> {
        self.connection
            .execute_batch(&format!("RELEASE {}", self.name))?;
        self.finished = true;
        Ok(())
    }
    pub fn rollback(mut self) -> Result<(), AppError> {
        self.connection
            .execute_batch(&format!("ROLLBACK TO {}; RELEASE {}", self.name, self.name))?;
        self.finished = true;
        Ok(())
    }
}
impl Drop for UnitOfWork<'_> {
    fn drop(&mut self) {
        if !self.finished {
            let _ = self
                .connection
                .execute_batch(&format!("ROLLBACK TO {}; RELEASE {}", self.name, self.name));
        }
    }
}
