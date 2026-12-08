use image::ImageFormat;
use reqwest::Client;
use serde::{Deserialize, Serialize};

/// Configuration for AI services loaded from environment
#[derive(Debug, Clone)]
pub struct AIServiceConfig {
    pub worker_url: String,
    pub imagekit_private_key: String,
    pub imagekit_url_endpoint: String,
}

impl AIServiceConfig {
    pub fn from_env() -> Result<Self, String> {
        let worker_url = std::env::var("NYRPLAY_AI_WORKER_URL").unwrap_or_default();
        let imagekit_private_key = std::env::var("IMAGEKIT_PRIVATE_KEY")
            .map_err(|_| "IMAGEKIT_PRIVATE_KEY not set in environment".to_string())?;
        let imagekit_url_endpoint = std::env::var("IMAGEKIT_URL_ENDPOINT")
            .map_err(|_| "IMAGEKIT_URL_ENDPOINT not set in environment".to_string())?;

        Ok(Self {
            worker_url,
            imagekit_private_key,
            imagekit_url_endpoint,
        })
    }
}

/// Track classification categories
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum TrackCategory {
    Official,
    SlowedReverb,
    Speedrun,
    TrendingTikTok,
    Other,
    Uncertain,
}

impl TrackCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            TrackCategory::Official => "official",
            TrackCategory::SlowedReverb => "slowed_reverb",
            TrackCategory::Speedrun => "speedrun",
            TrackCategory::TrendingTikTok => "trending_tiktok",
            TrackCategory::Other => "other",
            TrackCategory::Uncertain => "uncertain",
        }
    }
}

#[derive(Debug, Deserialize)]
struct WorkerClassifyResponse {
    category: TrackCategory,
}

/// Request for track classification
#[derive(Debug, Serialize)]
struct GeminiClassifyRequest {
    contents: Vec<GeminiContent>,
    generation_config: GeminiGenerationConfig,
}

#[derive(Debug, Serialize)]
struct GeminiContent {
    parts: Vec<GeminiPart>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GeminiPart {
    text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GeminiGenerationConfig {
    temperature: f32,
    max_output_tokens: u32,
    response_mime_type: String,
}

/// Response from Gemini API
#[derive(Debug, Deserialize)]
struct GeminiResponse {
    candidates: Vec<GeminiCandidate>,
}

#[derive(Debug, Deserialize)]
struct GeminiCandidate {
    content: GeminiResponseContent,
}

#[derive(Debug, Deserialize)]
struct GeminiResponseContent {
    parts: Vec<GeminiResponsePart>,
}

#[derive(Debug, Deserialize)]
struct GeminiResponsePart {
    text: String,
}

/// Classify a track using Gemini API
pub async fn classify_track(
    config: &AIServiceConfig,
    client: &Client,
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_sec: Option<u32>,
    id_token: Option<&str>,
) -> Result<TrackCategory, String> {
    let worker_url = config.worker_url.trim().trim_end_matches('/');
    if worker_url.is_empty() {
        return Err("NYRPLAY_AI_WORKER_URL not configured".to_string());
    }
    let token = id_token.unwrap_or("").trim();
    if token.is_empty() {
        return Err("Firebase ID token required for Cloudflare Worker".to_string());
    }

    let request = serde_json::json!({
        "title": title,
        "artist": artist,
        "album": album,
        "durationSec": duration_sec,
    });

    let response = client
        .post(format!("{worker_url}/v1/ai/classify"))
        .header("Authorization", format!("Bearer {token}"))
        .json(&request)
        .send()
        .await
        .map_err(|_| "Cloudflare Worker request failed".to_string())?;

    if !response.status().is_success() {
        return Err(format!("Cloudflare Worker returned HTTP {}", response.status()));
    }

    response.json::<WorkerClassifyResponse>()
        .await
        .map(|value| value.category)
        .map_err(|_| "Failed to parse Cloudflare Worker response".to_string())
}

fn build_classification_prompt(
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_sec: Option<u32>,
) -> String {
    let mut prompt = String::from(
        "Classify this music track into exactly ONE category. Respond with only a JSON object:\n\
        {\"category\": \"official\" | \"slowed_reverb\" | \"speedrun\" | \"trending_tiktok\" | \"other\"}\n\n\
        Categories:\n\
        - \"official\": Original studio releases, album tracks, official singles, official music videos\n\
        - \"slowed_reverb\": Slowed down versions with added reverb, \"slowed + reverb\", \"slowed down\"\n\
        - \"speedrun\": Sped up versions, nightcore, 2x speed, \"speed up\", chipmunk versions\n\
        - \"trending_tiktok\": Tracks currently viral on TikTok, TikTok remixes, sounds trending on social media\n\
        - \"other\": Covers, remixes (unless official), mashups, live versions, acoustic versions, instrumentals, karaoke, low quality uploads\n\n\
        Track: ",
    );

    prompt.push_str(title);
    prompt.push_str(" by ");
    prompt.push_str(artist);

    if let Some(album) = album {
        prompt.push_str(" (Album: ");
        prompt.push_str(album);
        prompt.push(')');
    }

    if let Some(duration) = duration_sec {
        prompt.push_str(&format!(" [Duration: {}s]", duration));
    }

    prompt.push_str("\n\nJSON Response:");
    prompt
}

fn parse_classification_response(text: &str) -> Result<TrackCategory, String> {
    // Try to parse as JSON first
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(text) {
        if let Some(category) = json.get("category").and_then(|c| c.as_str()) {
            return match category {
                "official" => Ok(TrackCategory::Official),
                "slowed_reverb" => Ok(TrackCategory::SlowedReverb),
                "speedrun" => Ok(TrackCategory::Speedrun),
                "trending_tiktok" => Ok(TrackCategory::TrendingTikTok),
                "other" => Ok(TrackCategory::Other),
                _ => Ok(TrackCategory::Other),
            };
        }
    }

    // Fallback: check for category in text
    let lower = text.to_lowercase();
    if lower.contains("official") {
        Ok(TrackCategory::Official)
    } else if lower.contains("slowed_reverb") || lower.contains("slowed") || lower.contains("reverb") {
        Ok(TrackCategory::SlowedReverb)
    } else if lower.contains("speedrun") || lower.contains("speed") || lower.contains("nightcore") {
        Ok(TrackCategory::Speedrun)
    } else if lower.contains("tiktok") || lower.contains("trending") {
        Ok(TrackCategory::TrendingTikTok)
    } else {
        Ok(TrackCategory::Other)
    }
}

/// Generate music recommendations using Gemini
#[derive(Debug, Serialize)]
struct GeminiRecommendRequest {
    contents: Vec<GeminiContent>,
    generation_config: GeminiGenerationConfig,
}

#[derive(Debug, Deserialize)]
struct GeminiRecommendResponse {
    candidates: Vec<GeminiCandidate>,
}

/// Get music recommendations based on user's library and preferences
pub async fn get_recommendations(
    config: &AIServiceConfig,
    client: &Client,
    user_tracks: &[UserTrackSummary],
    favorite_genres: &[String],
    favorite_artists: &[String],
    recent_plays: &[String],
    limit: usize,
    id_token: Option<&str>,
) -> Result<Vec<RecommendationResult>, String> {
    let worker_url = config.worker_url.trim().trim_end_matches('/');
    if worker_url.is_empty() {
        return Err("NYRPLAY_AI_WORKER_URL not configured".to_string());
    }
    let token = id_token.unwrap_or("").trim();
    if token.is_empty() {
        return Err("Firebase ID token required for Cloudflare Worker".to_string());
    }

    let request = serde_json::json!({
        "userTracks": user_tracks,
        "candidates": user_tracks,
        "favoriteGenres": favorite_genres,
        "favoriteArtists": favorite_artists,
        "recentPlays": recent_plays,
        "limit": limit.min(50).max(1),
    });

    let response = client
        .post(format!("{worker_url}/v1/ai/recommendation-assist"))
        .header("Authorization", format!("Bearer {token}"))
        .json(&request)
        .send()
        .await
        .map_err(|_| "Cloudflare Worker request failed".to_string())?;

    if !response.status().is_success() {
        return Err(format!("Cloudflare Worker returned HTTP {}", response.status()));
    }

    response.json::<WorkerRecommendationResponse>()
        .await
        .map(|value| value.recommendations)
        .map_err(|_| "Failed to parse Cloudflare Worker response".to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserTrackSummary {
    #[serde(default, alias = "trackId", alias = "id")]
    pub track_id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub genre: String,
    #[serde(default)]
    pub plays: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecommendationResult {
    #[serde(default, alias = "trackId", alias = "id")]
    pub track_id: String,
    pub title: String,
    pub artist: String,
    pub reason: String,
    pub confidence: f32,
    #[serde(default, alias = "musicType")]
    pub music_type: Option<String>,
    #[serde(default, alias = "trendStatus")]
    pub trend_status: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WorkerRecommendationResponse {
    recommendations: Vec<RecommendationResult>,
}

fn build_recommendation_prompt(
    user_tracks: &[UserTrackSummary],
    favorite_genres: &[String],
    favorite_artists: &[String],
    recent_plays: &[String],
    limit: usize,
) -> String {
    let mut prompt = String::from(
        "You are a music recommendation AI. Based on the user's listening history and preferences, \
        recommend tracks they would enjoy. Focus on OFFICIAL releases only (no slowed, sped up, \
        covers, or unofficial versions).\n\n\
        Respond with a JSON array of recommendations:\n\
        [\n\
        {\"title\": \"Track Title\", \"artist\": \"Artist Name\", \"reason\": \"Why this fits\", \"confidence\": 0.95}\n\
        ]\n\n",
    );

    if !user_tracks.is_empty() {
        prompt.push_str("User's Library (top tracks):\n");
        for track in user_tracks.iter().take(20) {
            prompt.push_str(&format!(
                "- {} by {} ({}, {} plays)\n",
                track.title, track.artist, track.genre, track.plays
            ));
        }
        prompt.push('\n');
    }

    if !favorite_genres.is_empty() {
        prompt.push_str(&format!(
            "Favorite Genres: {}\n\n",
            favorite_genres.join(", ")
        ));
    }

    if !favorite_artists.is_empty() {
        prompt.push_str(&format!(
            "Favorite Artists: {}\n\n",
            favorite_artists.join(", ")
        ));
    }

    if !recent_plays.is_empty() {
        prompt.push_str(&format!(
            "Recently Played: {}\n\n",
            recent_plays.join(", ")
        ));
    }

    prompt.push_str(&format!(
        "Provide exactly {} recommendations. Prioritize popular/official tracks. \
        Include diverse genres but weighted toward user preferences.\n\nJSON Array:",
        limit
    ));

    prompt
}

fn parse_recommendation_response(text: &str) -> Result<Vec<RecommendationResult>, String> {
    if let Ok(json) = serde_json::from_str::<Vec<RecommendationResult>>(text) {
        Ok(json)
    } else {
        Err("Failed to parse recommendation response".to_string())
    }
}

/// ImageKit service for profile photo management
pub mod imagekit {
    use super::*;

    const PROFILE_FOLDER: &str = "/NyrPlay/Photo_Profile";
    const COMPRESSION_QUALITY: u8 = 80;

    #[derive(Debug, Serialize, Deserialize)]
    pub struct UploadResponse {
        // ImageKit returns camelCase; the frontend consumes snake_case.
        #[serde(alias = "fileId")]
        pub file_id: String,
        pub name: String,
        pub url: String,
        #[serde(alias = "thumbnailUrl")]
        pub thumbnail_url: String,
        pub height: u32,
        pub width: u32,
        pub size: u64,
    }

    #[derive(Debug, Serialize, Deserialize)]
    pub struct DeleteResponse {
        pub message: String,
    }

    /// Compress image and return (bytes, file_extension, mime_type).
    fn compress_image(image_data: &[u8]) -> Result<(Vec<u8>, &'static str, &'static str), String> {
        let img = image::load_from_memory(image_data)
            .map_err(|e| format!("Failed to load image: {}", e))?;

        let mut output = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut output), ImageFormat::WebP)
            .map_err(|e| format!("Failed to compress image: {}", e))?;

        // Further compress using JPEG if WebP is too large
        if output.len() > 500_000 {
            let mut jpeg_output = Vec::new();
            img.write_to(&mut std::io::Cursor::new(&mut jpeg_output), ImageFormat::Jpeg)
                .map_err(|e| format!("Failed to compress to JPEG: {}", e))?;
            Ok((jpeg_output, "jpg", "image/jpeg"))
        } else {
            Ok((output, "webp", "image/webp"))
        }
    }

    fn is_valid_file_id(file_id: &str) -> bool {
        let len = file_id.len();
        (6..=128).contains(&len)
            && file_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    }

    /// Upload profile photo for a user (overwrites in-place and deletes old file after success)
    pub async fn upload_profile_photo(
        config: &AIServiceConfig,
        client: &Client,
        username: &str,
        image_data: &[u8],
        old_file_id: Option<&str>,
    ) -> Result<UploadResponse, String> {
        let (compressed, ext, mime) = compress_image(image_data)?;

        let filename = format!("{username}.{ext}");
        let folder = PROFILE_FOLDER;

        let form = reqwest::multipart::Form::new()
            .text("fileName", filename.clone())
            .text("folder", folder.to_string())
            .text("useUniqueFileName", "false")
            .text("overwriteFile", "true")
            .part(
                "file",
                reqwest::multipart::Part::bytes(compressed)
                    .file_name(filename)
                    .mime_str(mime)
                    .map_err(|e| format!("Invalid MIME type: {}", e))?,
            );

        // IMAGEKIT_URL_ENDPOINT is the media delivery base (e.g.
        // https://ik.imagekit.io/<id>), not the API host. Uploads must go to
        // the fixed upload host or ImageKit's CDN rejects the request.
        let url = "https://upload.imagekit.io/api/v1/files/upload".to_string();

        let response = client
            .post(&url)
            .basic_auth(&config.imagekit_private_key, Some(""))
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("ImageKit upload failed: {}", e))?;

        if !response.status().is_success() {
            let error_text = response.text().await.unwrap_or_default();
            return Err(format!("ImageKit upload error: {}", error_text));
        }

        let upload_response: UploadResponse = response
            .json()
            .await
            .map_err(|e| format!("Failed to parse ImageKit response: {}", e))?;

        if let Some(old_id) = old_file_id.map(str::trim).filter(|id| !id.is_empty()) {
            if old_id != upload_response.file_id && is_valid_file_id(old_id) {
                let _ = delete_file(config, client, old_id).await;
            }
        }

        Ok(upload_response)
    }

    /// Delete a file from ImageKit
    pub async fn delete_file(
        config: &AIServiceConfig,
        client: &Client,
        file_id: &str,
    ) -> Result<(), String> {
        let clean_id = file_id.trim();
        if !is_valid_file_id(clean_id) {
            return Err("Invalid ImageKit fileId".to_string());
        }
        let url = format!("https://api.imagekit.io/v1/files/{clean_id}");

        let response = client
            .delete(&url)
            .basic_auth(&config.imagekit_private_key, Some(""))
            .send()
            .await
            .map_err(|e| format!("ImageKit delete failed: {}", e))?;

        if !response.status().is_success() {
            let error_text = response.text().await.unwrap_or_default();
            return Err(format!("ImageKit delete error: {}", error_text));
        }

        Ok(())
    }

    /// Get file info from ImageKit
    pub async fn get_file_info(
        config: &AIServiceConfig,
        client: &Client,
        file_id: &str,
    ) -> Result<UploadResponse, String> {
        let url = format!("https://api.imagekit.io/v1/files/{}", file_id);

        let response = client
            .get(&url)
            .basic_auth(&config.imagekit_private_key, Some(""))
            .send()
            .await
            .map_err(|e| format!("ImageKit get failed: {}", e))?;

        if !response.status().is_success() {
            let error_text = response.text().await.unwrap_or_default();
            return Err(format!("ImageKit get error: {}", error_text));
        }

        let file_info: UploadResponse = response
            .json()
            .await
            .map_err(|e| format!("Failed to parse ImageKit response: {}", e))?;

        Ok(file_info)
    }
}

/// Username management - ensures uniqueness
pub mod username {
    use std::sync::Mutex;

    /// Store for tracking usernames (in production, use a proper database)
    pub struct UsernameRegistry {
        used: Mutex<std::collections::HashSet<String>>,
    }

    impl UsernameRegistry {
        pub fn new() -> Self {
            Self {
                used: Mutex::new(std::collections::HashSet::new()),
            }
        }

        pub fn claim(&self, username: &str) -> Result<(), String> {
            let normalized = normalize(username)?;

            let mut used = self.used.lock().map_err(|_| "Lock poisoned".to_string())?;
            if used.contains(&normalized) {
                return Err("Username already taken".to_string());
            }
            used.insert(normalized);
            Ok(())
        }

        pub fn release(&self, username: &str) {
            let normalized = username.trim().to_lowercase();
            if let Ok(mut used) = self.used.lock() {
                used.remove(&normalized);
            }
        }

        pub fn is_available(&self, username: &str) -> bool {
            let normalized = username.trim().to_lowercase();
            if let Ok(used) = self.used.lock() {
                !used.contains(&normalized)
            } else {
                false
            }
        }
    }

    /// Normalize and validate a username without reserving it. Used when the
    /// username is only an input (for example, the avatar file name).
    pub fn normalize(username: &str) -> Result<String, String> {
        let normalized = username.trim().to_lowercase();
        if normalized.is_empty() {
            return Err("Username cannot be empty".to_string());
        }
        if normalized.len() > 30 {
            return Err("Username too long (max 30 characters)".to_string());
        }
        if !normalized
            .chars()
            .all(|c| c.is_alphanumeric() || c == '_' || c == '-')
        {
            return Err(
                "Username can only contain letters, numbers, underscore, and hyphen".to_string(),
            );
        }
        Ok(normalized)
    }

    impl Default for UsernameRegistry {
        fn default() -> Self {
            Self::new()
        }
    }
}