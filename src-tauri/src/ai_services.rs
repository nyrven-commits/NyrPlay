use base64::{Engine as _, engine::general_purpose};
use image::ImageFormat;
use reqwest::Client;
use serde::{Deserialize, Serialize};

/// Configuration for AI services loaded from environment
#[derive(Debug, Clone)]
pub struct AIServiceConfig {
    pub gemini_api_key: String,
    pub imagekit_public_key: String,
    pub imagekit_private_key: String,
    pub imagekit_url_endpoint: String,
}

impl AIServiceConfig {
    pub fn from_env() -> Result<Self, String> {
        let gemini_api_key = std::env::var("GEMINI_API_KEY")
            .map_err(|_| "GEMINI_API_KEY not set in environment".to_string())?;
        let imagekit_public_key = std::env::var("IMAGEKIT_PUBLIC_KEY")
            .map_err(|_| "IMAGEKIT_PUBLIC_KEY not set in environment".to_string())?;
        let imagekit_private_key = std::env::var("IMAGEKIT_PRIVATE_KEY")
            .map_err(|_| "IMAGEKIT_PRIVATE_KEY not set in environment".to_string())?;
        let imagekit_url_endpoint = std::env::var("IMAGEKIT_URL_ENDPOINT")
            .map_err(|_| "IMAGEKIT_URL_ENDPOINT not set in environment".to_string())?;

        Ok(Self {
            gemini_api_key,
            imagekit_public_key,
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
}

impl TrackCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            TrackCategory::Official => "official",
            TrackCategory::SlowedReverb => "slowed_reverb",
            TrackCategory::Speedrun => "speedrun",
            TrackCategory::TrendingTikTok => "trending_tiktok",
            TrackCategory::Other => "other",
        }
    }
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
) -> Result<TrackCategory, String> {
    let prompt = build_classification_prompt(title, artist, album, duration_sec);

    let request = GeminiClassifyRequest {
        contents: vec![GeminiContent {
            parts: vec![GeminiPart { text: prompt }],
        }],
        generation_config: GeminiGenerationConfig {
            temperature: 0.1,
            max_output_tokens: 50,
            response_mime_type: "application/json".to_string(),
        },
    };

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key={}",
        config.gemini_api_key
    );

    let response = client
        .post(&url)
        .json(&request)
        .send()
        .await
        .map_err(|e| format!("Gemini API request failed: {}", e))?;

    if !response.status().is_success() {
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("Gemini API error: {}", error_text));
    }

    let gemini_response: GeminiResponse = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse Gemini response: {}", e))?;

    let text = gemini_response
        .candidates
        .first()
        .and_then(|c| c.content.parts.first())
        .map(|p| p.text.trim())
        .ok_or("Empty response from Gemini")?;

    parse_classification_response(text)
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
) -> Result<Vec<RecommendationResult>, String> {
    let prompt = build_recommendation_prompt(
        user_tracks,
        favorite_genres,
        favorite_artists,
        recent_plays,
        limit,
    );

    let request = GeminiRecommendRequest {
        contents: vec![GeminiContent {
            parts: vec![GeminiPart { text: prompt }],
        }],
        generation_config: GeminiGenerationConfig {
            temperature: 0.7,
            max_output_tokens: 1000,
            response_mime_type: "application/json".to_string(),
        },
    };

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key={}",
        config.gemini_api_key
    );

    let response = client
        .post(&url)
        .json(&request)
        .send()
        .await
        .map_err(|e| format!("Gemini API request failed: {}", e))?;

    if !response.status().is_success() {
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("Gemini API error: {}", error_text));
    }

    let gemini_response: GeminiRecommendResponse = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse Gemini response: {}", e))?;

    let text = gemini_response
        .candidates
        .first()
        .and_then(|c| c.content.parts.first())
        .map(|p| p.text.trim())
        .ok_or("Empty response from Gemini")?;

    parse_recommendation_response(text)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserTrackSummary {
    pub title: String,
    pub artist: String,
    pub genre: String,
    pub plays: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecommendationResult {
    pub title: String,
    pub artist: String,
    pub reason: String,
    pub confidence: f32,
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
    use uuid::Uuid;

    const PROFILE_FOLDER: &str = "NyrPlay/Photo_Profile";
    const COMPRESSION_QUALITY: u8 = 80;

    #[derive(Debug, Serialize, Deserialize)]
    pub struct UploadResponse {
        pub file_id: String,
        pub name: String,
        pub url: String,
        pub thumbnail_url: String,
        pub height: u32,
        pub width: u32,
        pub size: u64,
    }

    #[derive(Debug, Serialize, Deserialize)]
    pub struct DeleteResponse {
        pub message: String,
    }

    /// Compress image to 80% quality
    fn compress_image(image_data: &[u8]) -> Result<Vec<u8>, String> {
        let img = image::load_from_memory(image_data)
            .map_err(|e| format!("Failed to load image: {}", e))?;

        let mut output = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut output), ImageFormat::WebP)
            .map_err(|e| format!("Failed to compress image: {}", e))?;

        // Further compress to target quality using JPEG if WebP is too large
        if output.len() > 500_000 {
            let mut jpeg_output = Vec::new();
            img.write_to(&mut std::io::Cursor::new(&mut jpeg_output), ImageFormat::Jpeg)
                .map_err(|e| format!("Failed to compress to JPEG: {}", e))?;
            Ok(jpeg_output)
        } else {
            Ok(output)
        }
    }

    /// Generate authentication signature for ImageKit
    fn generate_signature(private_key: &str, token: &str, expire: i64) -> String {
        use hmac::{Hmac, Mac};
        use sha1::Sha1;
        type HmacSha1 = Hmac<Sha1>;

        let mut mac = HmacSha1::new_from_slice(private_key.as_bytes())
            .expect("HMAC can take key of any size");
        let data = format!("{}{}", token, expire);
        mac.update(data.as_bytes());
        let result = mac.finalize();
        general_purpose::STANDARD.encode(result.into_bytes())
    }

    /// Upload profile photo for a user
    pub async fn upload_profile_photo(
        config: &AIServiceConfig,
        client: &Client,
        username: &str,
        image_data: &[u8],
        old_file_id: Option<&str>,
    ) -> Result<UploadResponse, String> {
        // Delete old photo if exists
        if let Some(file_id) = old_file_id {
            let _ = delete_file(config, client, file_id).await;
        }

        // Compress image
        let compressed = compress_image(image_data)?;

        // Prepare upload
        let token = Uuid::new_v4().to_string();
        let expire = (chrono::Utc::now().timestamp() + 3600) as i64; // 1 hour
        let signature = generate_signature(&config.imagekit_private_key, &token, expire);

        let filename = format!("{}.webp", username);
        let folder = PROFILE_FOLDER;

        let form = reqwest::multipart::Form::new()
            .text("fileName", filename.clone())
            .text("folder", folder.to_string())
            .text("publicKey", config.imagekit_public_key.clone())
            .text("signature", signature)
            .text("expire", expire.to_string())
            .text("token", token)
            .part(
                "file",
                reqwest::multipart::Part::bytes(compressed)
                    .file_name(filename)
                    .mime_str("image/webp")
                    .map_err(|e| format!("Invalid MIME type: {}", e))?,
            );

        let url = format!("{}/api/v1/files/upload", config.imagekit_url_endpoint);

        let response = client
            .post(&url)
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

        Ok(upload_response)
    }

    /// Delete a file from ImageKit
    pub async fn delete_file(
        config: &AIServiceConfig,
        client: &Client,
        file_id: &str,
    ) -> Result<(), String> {
        let url = format!("{}/api/v1/files/{}", config.imagekit_url_endpoint, file_id);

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
        let url = format!("{}/api/v1/files/{}", config.imagekit_url_endpoint, file_id);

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
            let normalized = username.trim().to_lowercase();
            if normalized.is_empty() {
                return Err("Username cannot be empty".to_string());
            }
            if normalized.len() > 30 {
                return Err("Username too long (max 30 characters)".to_string());
            }
            if !normalized.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-') {
                return Err("Username can only contain letters, numbers, underscore, and hyphen".to_string());
            }

            let mut used = self.used.lock().map_err(|_| "Lock poisoned".to_string())?;
            if used.contains(&normalized) {
                return Err("Username already taken".to_string());
            }
            used.insert(normalized.clone());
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

    impl Default for UsernameRegistry {
        fn default() -> Self {
            Self::new()
        }
    }
}