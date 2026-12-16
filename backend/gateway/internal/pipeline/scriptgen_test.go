package pipeline

import "testing"

func TestNormalizeLanguage(t *testing.T) {
	tests := []struct {
		input string
		want  string
	}{
		{"Hindi", "hi-IN"},
		{"Bengali", "bn-IN"},
		{"Portuguese (Brazil)", "pt-BR"},
		{"Portuguese (Portugal)", "pt-PT"},
		{"German", "de-DE"},
		{"Deutsch", "de-DE"},
		{"French", "fr-FR"},
		{"Français", "fr-FR"},
		{"Spanish", "es-ES"},
		{"Español", "es-ES"},
		{"Italian", "it-IT"},
		{"Italiano", "it-IT"},
		{"Russian", "ru-RU"},
		{"Русский", "ru-RU"},
		{"Arabic", "ar"},
		{"العربية", "ar"},
		{"  German  ", "de-DE"},
		{"de-DE", "de-DE"},
		{"ar", "ar"},
		{"", ""},
	}

	for _, tt := range tests {
		t.Run(tt.input, func(t *testing.T) {
			if got := normalizeLanguage(tt.input); got != tt.want {
				t.Errorf("normalizeLanguage(%q) = %q, want %q",
					tt.input, got, tt.want)
			}
		})
	}
}
