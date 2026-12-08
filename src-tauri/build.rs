fn main() {
    // FLOCK_EXTENSION_DIR picks which extension folder gets embedded (out/private/extension or
    // out/public/extension from scripts/build-variant.js). Without it the app embeds ../extension.
    println!("cargo:rerun-if-env-changed=FLOCK_EXTENSION_DIR");
    let dir = std::env::var("FLOCK_EXTENSION_DIR").unwrap_or_else(|_| {
        format!("{}/../extension", std::env::var("CARGO_MANIFEST_DIR").unwrap())
    });
    println!("cargo:rerun-if-changed={}", dir);
    println!("cargo:rustc-env=FLOCK_EXT_DIR={}", dir);
    // Listing app commands here generates their permissions (allow-discord-status), which
    // capabilities/discord.json grants to the remote page.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["discord_status", "open_external"])),
    )
    .expect("failed to run tauri-build");
}
