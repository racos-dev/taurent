//! setShareLimits replaces every supported setting, even for a one-field edit.
use crate::capability::ResolvedCapabilities;
use serde::Deserialize;
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
pub enum ShareLimitAction {
    Default,
    Stop,
    Remove,
    RemoveWithContent,
    EnableSuperSeeding,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
pub enum ShareLimitsMode {
    Default,
    MatchAny,
    MatchAll,
}

#[derive(Debug, Default, Deserialize, PartialEq)]
pub struct ShareLimitsPatch {
    pub ratio_limit: Option<f64>,
    pub seeding_time_limit: Option<i32>,
    pub inactive_seeding_time_limit: Option<i32>,
    pub share_limit_action: Option<ShareLimitAction>,
    pub share_limits_mode: Option<ShareLimitsMode>,
}

// Only require fields used by this command. Older servers omit other TorrentDto fields.
#[derive(Deserialize)]
struct CurrentLimits {
    hash: String,
    #[serde(flatten)]
    limits: ShareLimitsPatch,
}

type Form = Vec<(&'static str, String)>;

impl ShareLimitsPatch {
    pub fn grouped_forms(
        &self,
        hashes: &[String],
        info: serde_json::Value,
        caps: &ResolvedCapabilities,
        confirmed_removal: Option<ShareLimitAction>,
    ) -> Result<BTreeMap<Form, Vec<String>>, &'static str> {
        if self == &Self::default() {
            return Err("No share limit changes specified");
        }
        if (self.inactive_seeding_time_limit.is_some()
            && !caps.supports_inactive_seeding_time_limit)
            || (self.share_limit_action.is_some() && !caps.supports_share_limit_action)
            || (self.share_limits_mode.is_some() && !caps.supports_share_limits_mode)
        {
            return Err("Server does not support the requested share limit settings");
        }

        let rows: Vec<CurrentLimits> =
            serde_json::from_value(info).map_err(|_| "Invalid torrent share limits response")?;
        let mut pending: HashSet<_> = hashes.iter().collect();
        let mut groups = BTreeMap::<Form, Vec<String>>::new();
        for row in rows {
            if !pending.remove(&row.hash) {
                return Err("Unexpected or duplicate torrent in share limits response");
            }
            let form = self.merge(row.limits, caps, confirmed_removal)?;
            groups.entry(form).or_default().push(row.hash);
        }
        if !pending.is_empty() || groups.is_empty() {
            return Err("Selected torrents are missing. Refresh the selection and try again");
        }
        Ok(groups)
    }

    fn merge(
        &self,
        current: Self,
        caps: &ResolvedCapabilities,
        confirmed_removal: Option<ShareLimitAction>,
    ) -> Result<Form, &'static str> {
        let ratio = self
            .ratio_limit
            .or(current.ratio_limit)
            .filter(|r| r.is_finite() && (*r >= 0.0 || *r == -1.0 || *r == -2.0))
            .ok_or("Missing or invalid ratio limit")?;
        let time = self
            .seeding_time_limit
            .or(current.seeding_time_limit)
            .filter(|t| *t >= -2)
            .ok_or("Missing or invalid seeding time limit")?;
        let mut form = vec![
            ("ratioLimit", ratio.to_string()),
            ("seedingTimeLimit", time.to_string()),
        ];
        if caps.supports_inactive_seeding_time_limit {
            let inactive = self
                .inactive_seeding_time_limit
                .or(current.inactive_seeding_time_limit)
                .filter(|t| *t >= -2)
                .ok_or("Missing or invalid inactive seeding time limit")?;
            form.push(("inactiveSeedingTimeLimit", inactive.to_string()));
        }
        if caps.supports_share_limit_action {
            use ShareLimitAction::*;
            let action = self
                .share_limit_action
                .or(current.share_limit_action)
                .ok_or("Missing share limit action")?;
            // A preserved action may have changed since the dialog opened.
            let name = match action {
                Default => "Default",
                Stop => "Stop",
                EnableSuperSeeding => "EnableSuperSeeding",
                Remove if matches!(confirmed_removal, Some(Remove | RemoveWithContent)) => "Remove",
                RemoveWithContent if confirmed_removal == Some(RemoveWithContent) => {
                    "RemoveWithContent"
                }
                _ => return Err("share_limits_removal_unconfirmed"),
            };
            form.push(("shareLimitAction", name.into()));
        }
        if caps.supports_share_limits_mode {
            let mode = match self.share_limits_mode.or(current.share_limits_mode) {
                Some(ShareLimitsMode::Default) => "Default",
                Some(ShareLimitsMode::MatchAny) => "MatchAny",
                Some(ShareLimitsMode::MatchAll) => "MatchAll",
                None => return Err("Missing share limits mode"),
            };
            form.push(("shareLimitsMode", mode.into()));
        }
        Ok(form)
    }
}
