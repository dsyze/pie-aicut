use serde_json::{json, Value};
use std::sync::OnceLock;

pub(super) fn negotiate(version: Option<&str>) -> &'static str {
    match version {
        Some("2025-06-18" | "2025-11-25") => "2025-06-18",
        Some("2025-03-26") => "2025-03-26",
        _ => "2024-11-05",
    }
}

fn catalog() -> &'static Value {
    static CATALOG: OnceLock<Value> = OnceLock::new();
    CATALOG.get_or_init(|| {
        serde_json::from_str(include_str!("../../../mcp-output-schemas.json"))
            .expect("invalid shared MCP output catalog")
    })
}

pub(super) fn schema(name: &str) -> Value {
    if name.starts_with("plugin__") {
        // PluginAgentTool has no declared output contract. Keep native object
        // fields, or wrap a scalar/array in result for object-only clients.
        return json!({
            "type": "object",
            "properties": { "result": { "description": "Non-object plugin result" } },
            "additionalProperties": true
        });
    }
    let catalog = catalog();
    let mut properties = catalog["tools"][name]
        .as_object()
        .cloned()
        .unwrap_or_default();
    if catalog["taskTools"]
        .as_array()
        .unwrap()
        .iter()
        .any(|n| n == name)
    {
        // Synchronous fields take precedence on tools that also return a job.
        for (key, field) in catalog["taskProperties"].as_object().unwrap() {
            properties
                .entry(key.clone())
                .or_insert_with(|| field.clone());
        }
    }
    json!({ "type": "object", "properties": properties, "additionalProperties": true })
}

fn object(value: Value) -> Value {
    if value.is_object() {
        value
    } else {
        json!({ "result": value })
    }
}

pub(super) fn result(name: &str, mut data: Value, structured: bool) -> Value {
    let plugin = name.starts_with("plugin__");
    if plugin && data["content"].is_array() {
        let content = data["content"].take();
        let mut reply = json!({ "content": content });
        if data["isError"].is_boolean() {
            reply["isError"] = data["isError"].take();
        }
        if data["_meta"].is_object() {
            reply["_meta"] = data["_meta"].take();
        }
        if structured && reply["isError"] != true {
            reply["structuredContent"] = if let Some(value) = data.get_mut("structuredContent") {
                object(value.take())
            } else {
                // Do not copy potentially large image/audio content blocks.
                let fields = data.as_object_mut().unwrap();
                for key in ["content", "isError", "_meta", "imageBase64"] {
                    fields.remove(key);
                }
                data
            };
        }
        return reply;
    }

    let mut blocks = Vec::new();
    let image_field = if plugin { "imageBase64" } else { "base64" };
    if (plugin || matches!(name, "render_frame_at" | "render_strip"))
        && data[image_field].is_string()
    {
        let b64 = data.as_object_mut().unwrap().remove(image_field).unwrap();
        let mime = data["mimeType"].as_str().unwrap_or("image/png");
        blocks.push(json!({ "type": "image", "data": b64, "mimeType": mime }));
    }
    blocks.push(
        json!({ "type": "text", "text": serde_json::to_string_pretty(&data).unwrap_or_default() }),
    );
    let mut reply = json!({ "content": blocks });
    if structured {
        reply["structuredContent"] = object(data);
    }
    reply
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn negotiated_versions_and_legacy_blocks() {
        assert_eq!(negotiate(None), "2024-11-05");
        assert_eq!(negotiate(Some("2025-03-26")), "2025-03-26");
        assert_eq!(negotiate(Some("2025-11-25")), "2025-06-18");
        let frame = json!({"width": 320, "base64":"AA=="});
        let result_new = result("render_frame_at", frame.clone(), true);
        let result_old = result("render_frame_at", frame, false);
        assert_eq!(result_new["content"], result_old["content"]);
        assert_eq!(result_new["structuredContent"], json!({"width":320}));
        assert_eq!(result_new["content"][0]["data"], "AA==");
        assert!(result_old.get("structuredContent").is_none());
    }

    #[test]
    fn preserves_native_plugin_blocks_and_wraps_non_objects() {
        let plugin = "plugin__a__b";
        let native =
            json!({"content":[{"type":"text","text":"ready"}],"structuredContent":{"bpm":97}});
        assert_eq!(result(plugin, native.clone(), true), native);
        assert_eq!(
            result(plugin, json!([1, 2]), true)["structuredContent"],
            json!({"result":[1,2]})
        );
        let err = json!({"isError":true, "content":[{"type":"text","text":"failure"}]});
        assert_eq!(result(plugin, err.clone(), true), err);
    }
}
