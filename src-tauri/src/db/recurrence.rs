//! Dates of a recurring series. `src/utils/date.ts` implements the same rules for the interface;
//! both are checked against `src/utils/recurrence.fixtures.json`.

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime};

#[derive(Debug, Clone, Copy)]
pub struct Series<'a> {
    /// First occurrence, with index 0.
    pub start: NaiveDateTime,
    pub rule: &'a str,
    /// Day of the month wanted by a monthly series; shorter months use their last day.
    pub anchor_day: u32,
}

impl Series<'_> {
    /// Start of the occurrence `index`. None if the series has no such occurrence.
    pub fn occurrence(&self, index: i64) -> Option<NaiveDateTime> {
        if index < 0 {
            return None;
        }
        match self.rule {
            "DAILY" => self.start.checked_add_signed(Duration::try_days(index)?),
            "WEEKLY" => self
                .start
                .checked_add_signed(Duration::try_days(index.checked_mul(7)?)?),
            "MONTHLY" => {
                let months = i64::from(self.start.year()) * 12 + i64::from(self.start.month0()) + index;
                let year = i32::try_from(months.div_euclid(12)).ok()?;
                let month = u32::try_from(months.rem_euclid(12)).ok()? + 1;
                (28..=self.anchor_day.clamp(28, 31))
                    .rev()
                    .find_map(|last| NaiveDate::from_ymd_opt(year, month, self.anchor_day.min(last)))
                    .map(|date| date.and_time(self.start.time()))
            }
            _ => (index == 0).then_some(self.start),
        }
    }

    /// Index of the first occurrence that starts after `moment`.
    pub fn first_index_after(&self, moment: NaiveDateTime) -> i64 {
        if moment < self.start {
            return 0;
        }
        match self.rule {
            "DAILY" => (moment - self.start).num_days() + 1,
            "WEEKLY" => (moment - self.start).num_days() / 7 + 1,
            "MONTHLY" => {
                let months = i64::from(moment.year() - self.start.year()) * 12
                    + i64::from(moment.month())
                    - i64::from(self.start.month());
                match self.occurrence(months) {
                    Some(same_month) if same_month > moment => months,
                    _ => months + 1,
                }
            }
            _ => 1,
        }
    }
}
