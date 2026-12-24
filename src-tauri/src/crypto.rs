use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone)]
pub struct EncryptedNotePayload {
    pub salt_b64: String,
    pub nonce_b64: String,
    pub ciphertext_b64: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct PlaintextEnvelope {
    html: String,
    plain: String,
}

/// Computes lowercase hex SHA-256 digest for attachment deduplication.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn derive_key_argon2id(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    if password.is_empty() {
        return Err("La contraseña no puede estar vacía".into());
    }
    // OWASP-aligned Argon2id parameters balanced for fast local desktop UX (~19 MiB, 2 iterations)
    let params = Params::new(19_456, 2, 1, Some(32))
        .map_err(|e| format!("Error configurando Argon2id: {e}"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; 32];
    argon2
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Error derivando clave Argon2id: {e}"))?;
    Ok(key)
}

/// Encrypts note HTML + plain text using Argon2id + AES-256-GCM with fresh random salt & nonce.
pub fn encrypt_note_content(
    password: &str,
    html: &str,
    plain: &str,
) -> Result<EncryptedNotePayload, String> {
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    let mut rng = rand::rngs::OsRng;
    rng.fill_bytes(&mut salt);
    rng.fill_bytes(&mut nonce_bytes);

    let key = derive_key_argon2id(password, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Error inicializando AES-256-GCM: {e}"))?;

    let envelope = PlaintextEnvelope {
        html: html.to_string(),
        plain: plain.to_string(),
    };
    let plaintext = serde_json::to_vec(&envelope)
        .map_err(|e| format!("Error serializando contenido para cifrar: {e}"))?;

    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext.as_ref())
        .map_err(|_| "Error cifrando el contenido de la nota".to_string())?;

    let b64 = base64::engine::general_purpose::STANDARD;
    Ok(EncryptedNotePayload {
        salt_b64: b64.encode(salt),
        nonce_b64: b64.encode(nonce_bytes),
        ciphertext_b64: b64.encode(ciphertext),
    })
}

/// Decrypts note HTML + plain text; returns an error if the password is wrong or data is tampered.
pub fn decrypt_note_content(
    password: &str,
    salt_b64: &str,
    nonce_b64: &str,
    ciphertext_b64: &str,
) -> Result<(String, String), String> {
    let b64 = base64::engine::general_purpose::STANDARD;
    let salt = b64
        .decode(salt_b64.trim())
        .map_err(|_| "Metadatos de cifrado inválidos (salt)".to_string())?;
    let nonce_bytes = b64
        .decode(nonce_b64.trim())
        .map_err(|_| "Metadatos de cifrado inválidos (nonce)".to_string())?;
    if nonce_bytes.len() != 12 {
        return Err("Longitud de nonce inválida".into());
    }
    let ciphertext = b64
        .decode(ciphertext_b64.trim())
        .map_err(|_| "Contenido cifrado inválido".to_string())?;

    let key = derive_key_argon2id(password, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Error inicializando AES-256-GCM: {e}"))?;

    let plaintext = cipher
        .decrypt(Nonce::from_slice(&nonce_bytes), ciphertext.as_ref())
        .map_err(|_| "Contraseña incorrecta o contenido dañado".to_string())?;

    let env: PlaintextEnvelope = serde_json::from_slice(&plaintext)
        .map_err(|_| "Error leyendo el contenido descifrado".to_string())?;
    Ok((env.html, env.plain))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sha256_and_argon2_aes_gcm_roundtrip() {
        let digest = sha256_hex(b"minerva");
        assert_eq!(digest.len(), 64);
        assert_eq!(digest, sha256_hex(b"minerva"));
        assert_ne!(digest, sha256_hex(b"minerva2"));

        let enc = encrypt_note_content(
            "clave-segura-123",
            "<p>Secreto local</p>",
            "Secreto local",
        )
        .unwrap();
        assert!(!enc.ciphertext_b64.contains("Secreto"));

        let (html, plain) = decrypt_note_content(
            "clave-segura-123",
            &enc.salt_b64,
            &enc.nonce_b64,
            &enc.ciphertext_b64,
        )
        .unwrap();
        assert_eq!(html, "<p>Secreto local</p>");
        assert_eq!(plain, "Secreto local");

        let wrong = decrypt_note_content(
            "otra-clave",
            &enc.salt_b64,
            &enc.nonce_b64,
            &enc.ciphertext_b64,
        );
        assert!(wrong.is_err());
    }
}
