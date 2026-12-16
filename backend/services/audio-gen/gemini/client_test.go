package gemini

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSynthesizeRequestAndAudioResponse(t *testing.T) {
	expectedAudio := []byte("RIFF-test-wav-data")
	encodedAudio := base64.StdEncoding.EncodeToString(expectedAudio)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("method = %s, want POST", r.Method)
		}
		if !strings.HasSuffix(r.URL.Path, "/models/gemini-3.8-flash-tts:generateContent") {
			t.Errorf("unexpected request path: %s", r.URL.Path)
		}
		if got := r.Header.Get("x-goog-api-key"); got != "test-api-key" {
			t.Errorf("API key header = %q, want test-api-key", got)
		}

		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("read request body: %v", err)
			return
		}

		var request map[string]interface{}
		if err := json.Unmarshal(body, &request); err != nil {
			t.Errorf("decode request body: %v", err)
			return
		}

		contents := request["contents"].([]interface{})
		content := contents[0].(map[string]interface{})
		parts := content["parts"].([]interface{})
		part := parts[0].(map[string]interface{})

		if got := part["text"]; got != "Guten Morgen" {
			t.Errorf("text = %v, want Guten Morgen", got)
		}

		config := request["generationConfig"].(map[string]interface{})
		speech := config["speechConfig"].(map[string]interface{})
		if got := speech["languageCode"]; got != "de-DE" {
			t.Errorf("languageCode = %v, want de-DE", got)
		}
		voiceConfig := speech["voiceConfig"].(map[string]interface{})
		prebuilt := voiceConfig["prebuiltVoiceConfig"].(map[string]interface{})

		if got := prebuilt["voice"]; got != "Kore" {
			t.Errorf("voice = %v, want Kore", got)
		}
		if _, exists := prebuilt["voiceName"]; exists {
			t.Error("request still contains deprecated voiceName field")
		}

		if err := json.NewEncoder(w).Encode(map[string]interface{}{
			"candidates": []interface{}{
				map[string]interface{}{
					"content": map[string]interface{}{
						"parts": []interface{}{
							map[string]interface{}{
								"inlineData": map[string]interface{}{
									"mimeType": "audio/wav",
									"data":     encodedAudio,
								},
							},
						},
					},
				},
			},
		}); err != nil {
			t.Errorf("write mock response: %v", err)
		}
	}))
	defer server.Close()

	client := &Client{
		APIKey:     "test-api-key",
		BaseURL:    server.URL,
		HTTPClient: server.Client(),
	}

	audio, err := client.Synthesize("Guten Morgen", "de-DE", "unknown")
	if err != nil {
		t.Fatalf("Synthesize() error = %v", err)
	}

	if string(audio) != string(expectedAudio) {
		t.Errorf("audio = %q, want %q", audio, expectedAudio)
	}
}

func TestGeminiLanguageCode(t *testing.T) {
	tests := []struct {
		input string
		want  string
	}{
		{"de-DE", "de-DE"},
		{"fr-FR", "fr-FR"},
		{"es-ES", "es-ES"},
		{"it-IT", "it-IT"},
		{"ru-RU", "ru-RU"},
		{"pt-BR", "pt-BR"},
		{"pt-PT", "pt-PT"},
		{"ar", "ar-XA"},
	}

	for _, tt := range tests {
		t.Run(tt.input, func(t *testing.T) {
			if got := geminiLanguageCode(tt.input); got != tt.want {
				t.Errorf("geminiLanguageCode(%q) = %q, want %q", tt.input, got, tt.want)
			}
		})
	}
}

func TestSynthesizeUsesArabicLanguageCode(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request map[string]interface{}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Errorf("decode request: %v", err)
			return
		}

		config := request["generationConfig"].(map[string]interface{})
		speech := config["speechConfig"].(map[string]interface{})

		if got := speech["languageCode"]; got != "ar-XA" {
			t.Errorf("languageCode = %v, want ar-XA", got)
		}

		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"candidates": []interface{}{
				map[string]interface{}{
					"content": map[string]interface{}{
						"parts": []interface{}{
							map[string]interface{}{
								"inlineData": map[string]interface{}{
									"mimeType": "audio/wav",
									"data":     base64.StdEncoding.EncodeToString([]byte("test-audio")),
								},
							},
						},
					},
				},
			},
		})
	}))
	defer server.Close()

	client := &Client{
		APIKey:     "test-api-key",
		BaseURL:    server.URL,
		HTTPClient: server.Client(),
	}

	_, err := client.Synthesize("مرحبا", "ar", "unknown")
	if err != nil {
		t.Fatalf("Synthesize() error = %v", err)
	}
}
