//! AquaCall domain: contracts, invariants and pure rules.
//!
//! No I/O, no HTTP, no models. Every timestamp is an integer number of
//! milliseconds on the single reference timeline of the original audio,
//! and ranges are half-open `[start_ms, end_ms)`.

pub mod analysis;
pub mod audit;
pub mod scoring;
pub mod template;

pub use analysis::*;
pub use audit::*;
pub use scoring::*;
pub use template::*;

use serde::{Deserialize, Serialize};

/// Half-open time range in milliseconds on the reference timeline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeRange {
    pub start_ms: u64,
    pub end_ms: u64,
}

impl TimeRange {
    pub fn new(start_ms: u64, end_ms: u64) -> Self {
        Self { start_ms, end_ms }
    }
    pub fn len(&self) -> u64 {
        self.end_ms.saturating_sub(self.start_ms)
    }
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
    pub fn overlap(&self, other: &TimeRange) -> u64 {
        let s = self.start_ms.max(other.start_ms);
        let e = self.end_ms.min(other.end_ms);
        e.saturating_sub(s)
    }
}

/// Merge possibly-overlapping ranges into a sorted, disjoint union.
pub fn union_ranges(mut ranges: Vec<TimeRange>) -> Vec<TimeRange> {
    ranges.retain(|r| !r.is_empty());
    ranges.sort_by_key(|r| (r.start_ms, r.end_ms));
    let mut out: Vec<TimeRange> = Vec::with_capacity(ranges.len());
    for r in ranges {
        match out.last_mut() {
            Some(last) if r.start_ms <= last.end_ms => last.end_ms = last.end_ms.max(r.end_ms),
            _ => out.push(r),
        }
    }
    out
}

/// Total length of a disjoint, sorted set of ranges.
pub fn total_len(ranges: &[TimeRange]) -> u64 {
    ranges.iter().map(TimeRange::len).sum()
}

/// Intersection of two disjoint, sorted range sets.
pub fn intersect_ranges(a: &[TimeRange], b: &[TimeRange]) -> Vec<TimeRange> {
    let (mut i, mut j) = (0, 0);
    let mut out = Vec::new();
    while i < a.len() && j < b.len() {
        let s = a[i].start_ms.max(b[j].start_ms);
        let e = a[i].end_ms.min(b[j].end_ms);
        if s < e {
            out.push(TimeRange::new(s, e));
        }
        if a[i].end_ms < b[j].end_ms {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(s: u64, e: u64) -> TimeRange {
        TimeRange::new(s, e)
    }

    #[test]
    fn union_merges_touching_and_overlapping() {
        let u = union_ranges(vec![
            r(500, 900),
            r(0, 100),
            r(100, 200),
            r(800, 1000),
            r(50, 50),
        ]);
        assert_eq!(u, vec![r(0, 200), r(500, 1000)]);
        assert_eq!(total_len(&u), 700);
    }

    #[test]
    fn intersection_of_sets() {
        let a = vec![r(0, 100), r(200, 400)];
        let b = vec![r(50, 250), r(390, 500)];
        assert_eq!(
            intersect_ranges(&a, &b),
            vec![r(50, 100), r(200, 250), r(390, 400)]
        );
    }
}
