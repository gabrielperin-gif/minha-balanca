package com.minhabalanca.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Microfone para o diário: abre a tela de voz do Google (a mesma da busca) e
 * devolve o texto falado. Como quem grava é o app do Google, este app não
 * precisa da permissão de microfone e nunca recebe o áudio.
 */
@CapacitorPlugin(name = "Voice")
class VoicePlugin : Plugin() {

    private var launcher: ActivityResultLauncher<Intent>? = null
    private var pendingCall: PluginCall? = null

    override fun load() {
        launcher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val call = pendingCall ?: return@registerForActivityResult
            pendingCall = null
            val text = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
            if (result.resultCode == Activity.RESULT_OK && !text.isNullOrBlank()) {
                call.resolve(JSObject().put("text", text))
            } else {
                call.reject("cancelado", "CANCELLED")
            }
        }
    }

    @PluginMethod
    fun listen(call: PluginCall) {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
            .putExtra(RecognizerIntent.EXTRA_PROMPT, call.getString("prompt") ?: "O que você comeu?")
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            // Espera um pouco mais antes de encerrar, para dar tempo de pensar no peso.
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L)
        pendingCall?.reject("cancelado", "CANCELLED")
        pendingCall = call
        try {
            launcher?.launch(intent)
        } catch (e: ActivityNotFoundException) {
            pendingCall = null
            call.reject("Este celular não tem o reconhecimento de voz do Google. Escreva, ou use o microfone do teclado.")
        }
    }
}
