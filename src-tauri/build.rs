fn main() {
    // FLOCK_EXT_DIR is the extension folder main.rs embeds in the app.
    println!("cargo:rustc-env=FLOCK_EXT_DIR={}/../extension",
        std::env::var("CARGO_MANIFEST_DIR").unwrap());
    println!("cargo:rerun-if-changed=../extension");
    tauri_build::build()
}
