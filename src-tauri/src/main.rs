// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod discord;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

// Opens a web link in the default browser instead of a new FlockMod window.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("only web links open externally".into());
    }
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .manage(discord::start())
        .invoke_handler(tauri::generate_handler![discord::discord_status, open_external])
        .setup(|app| {
            
            #[cfg(debug_assertions)]
            {
                if let Some(window) = app.get_webview_window("flockmod-window") {
                    let _ = window.open_devtools();
                }
            }
            let flockmod_override_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/flockmod.js"));
            let chat_only_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/chatonly.js"));
            let mirror_strokes_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/mirror-strokes.js"));
            let mirror_images_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/mirror-images.js"));
            let injected_mod_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/injected.js"));
            let room_workspace_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/room-workspace.js"));
            let bridge_view_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/bridge-view.js"));
            let old_art_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/old-art.js"));
            let css_override_code = include_str!(concat!(env!("FLOCK_EXT_DIR"), "/flockmod.css"));
            let discord_status_code = include_str!("discord-status.js");
            let external_links_code = include_str!("external-links.js");

            //Build the combined script with safety checks
            let full_init_script = format!(
                r#"
                (function() {{
                    if (location.origin !== 'https://flockmod.com' ||
                        !/^\/(draw|r)\//.test(location.pathname) ||
                        (window !== window.top && !window.frameElement?.hasAttribute('data-flock-room-frame'))) {{
                        return;
                    }}
                    const mirrorFrame = window !== window.top &&
                        window.frameElement?.getAttribute('data-flock-room-frame') === 'mirror' &&
                        new URLSearchParams(location.search).get('flockMirror') === '1';
                    const OVERRIDE_JS = {over_js:?};
                    const CHAT_ONLY_JS = {chat_only_js:?};
                    const MIRROR_STROKES_JS = {mirror_strokes_js:?};
                    const MIRROR_IMAGES_JS = {mirror_images_js:?};
                    const INJECTED_JS = {inj_js:?};
                    const ROOM_WORKSPACE_JS = {workspace_js:?};
                    const BRIDGE_VIEW_JS = {bridge_js:?};
                    const OLD_ART_JS = {old_art_js:?};
                    const OVERRIDE_CSS = {css:?};
                    const DISCORD_STATUS_JS = {discord_js:?};
                    const EXTERNAL_LINKS_JS = {links_js:?};

                    function startInterception() {{
                        // Inject CSS immediately if possible
                        const style = document.createElement('style');
                        style.textContent = OVERRIDE_CSS;
                        (document.head || document.documentElement).appendChild(style);

                        const observer = new MutationObserver((mutations) => {{
                            for (const mutation of mutations) {{
                                for (const node of mutation.addedNodes) {{
                                    if (node.tagName === 'SCRIPT' && node.src && node.src.includes('flockmod.js')) {{
                                        // Block the original
                                        if (node.parentNode) {{
                                            node.parentNode.removeChild(node);
                                        }}
                                        
                                        const scripts = [EXTERNAL_LINKS_JS, OVERRIDE_JS, mirrorFrame ? CHAT_ONLY_JS : MIRROR_STROKES_JS, MIRROR_IMAGES_JS, ROOM_WORKSPACE_JS, BRIDGE_VIEW_JS, OLD_ART_JS];
                                        if (!mirrorFrame) scripts.push(INJECTED_JS);
                                        if (window === window.top) scripts.push(DISCORD_STATUS_JS);
                                        for (const code of scripts) {{
                                            const replacement = document.createElement('script');
                                            replacement.textContent = code;
                                            document.head.appendChild(replacement);
                                        }}

                                        observer.disconnect();
                                        console.log('[Mod] Interception successful');
                                        return;
                                    }}
                                }}
                            }}
                        }});

                        observer.observe(document, {{ childList: true, subtree: true }});
                    }}

                    // Wait for the document to load
                    if (document.documentElement || document.body) {{
                        startInterception();
                    }} else {{
                        // Extreme fallback for very early execution
                        const initObserver = new MutationObserver(() => {{
                            if (document.documentElement) {{
                                initObserver.disconnect();
                                startInterception();
                            }}
                        }});
                        initObserver.observe(document, {{ childList: true, subtree: true }});
                    }}
                }})();
                "#,
                over_js = flockmod_override_code,
                chat_only_js = chat_only_code,
                mirror_strokes_js = mirror_strokes_code,
                mirror_images_js = mirror_images_code,
                inj_js = injected_mod_code,
                workspace_js = room_workspace_code,
                bridge_js = bridge_view_code,
                old_art_js = old_art_code,
                css = css_override_code,
                discord_js = discord_status_code,
                links_js = external_links_code
            );

            // 3. Create the window
            WebviewWindowBuilder::new(
                app,
                "flockmod-window",
                WebviewUrl::External("https://flockmod.com/draw/".parse().unwrap())
            )
            .title("flockmoD")
            .initialization_script_for_all_frames(&full_init_script)
            .inner_size(1280.0, 800.0)
            .build()?;


            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
