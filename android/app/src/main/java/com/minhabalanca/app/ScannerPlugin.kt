package com.minhabalanca.app

import android.app.Activity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions

/**
 * Câmera para o diário alimentar, com o ML Kit do Google (roda no celular,
 * sem internet depois de baixado, e sem pedir permissão de câmera: as telas
 * de câmera são do Google Play Services).
 *
 *  - barcode(): lê o código de barras da embalagem (EAN/UPC).
 *  - label(): fotografa a tabela nutricional (com recorte automático, ou
 *    escolhendo uma foto da galeria) e devolve o texto lido, palavra por
 *    palavra, com a posição de cada uma. O JavaScript (js/label.js) monta as
 *    linhas e colunas da tabela a partir disso.
 */
@CapacitorPlugin(name = "Scanner")
class ScannerPlugin : Plugin() {

    private var scanLauncher: ActivityResultLauncher<IntentSenderRequest>? = null
    private var pendingCall: PluginCall? = null

    override fun load() {
        scanLauncher = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
            val call = pendingCall ?: return@registerForActivityResult
            pendingCall = null
            if (result.resultCode != Activity.RESULT_OK) {
                call.reject("cancelado", "CANCELLED")
                return@registerForActivityResult
            }
            val uri = GmsDocumentScanningResult.fromActivityResultIntent(result.data)?.pages?.firstOrNull()?.imageUri
            if (uri == null) {
                call.reject("Nenhuma foto foi tirada.")
                return@registerForActivityResult
            }
            recognize(call, uri)
        }
    }

    @PluginMethod
    fun barcode(call: PluginCall) {
        val options = GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8, Barcode.FORMAT_UPC_A, Barcode.FORMAT_UPC_E)
            .enableAutoZoom()
            .build()
        GmsBarcodeScanning.getClient(activity, options).startScan()
            .addOnSuccessListener { b ->
                val code = b.rawValue
                if (code.isNullOrBlank()) call.reject("Não consegui ler o código.")
                else call.resolve(JSObject().put("code", code))
            }
            .addOnCanceledListener { call.reject("cancelado", "CANCELLED") }
            .addOnFailureListener { e -> call.reject(friendly(e)) }
    }

    @PluginMethod
    fun label(call: PluginCall) {
        val options = GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(true)
            .setPageLimit(1)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_BASE)
            .build()
        GmsDocumentScanning.getClient(options).getStartScanIntent(activity)
            .addOnSuccessListener { sender ->
                pendingCall = call
                scanLauncher?.launch(IntentSenderRequest.Builder(sender).build())
            }
            .addOnFailureListener { e -> call.reject(friendly(e)) }
    }

    private fun recognize(call: PluginCall, uri: android.net.Uri) {
        val image = try {
            InputImage.fromFilePath(context, uri)
        } catch (e: Exception) {
            call.reject("Não consegui abrir a foto: ${e.message}")
            return
        }
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).process(image)
            .addOnSuccessListener { text ->
                val words = JSArray()
                for (block in text.textBlocks) for (line in block.lines) for (el in line.elements) {
                    val r = el.boundingBox ?: continue
                    words.put(
                        JSObject().put("t", el.text).put("x", r.left).put("y", r.top)
                            .put("w", r.width()).put("h", r.height())
                    )
                }
                call.resolve(
                    JSObject().put("text", text.text).put("words", words)
                        .put("width", image.width).put("height", image.height)
                )
            }
            .addOnFailureListener { e -> call.reject(friendly(e)) }
    }

    private fun friendly(e: Exception): String {
        val m = e.message ?: e.toString()
        return if (m.contains("download", true) || m.contains("module", true))
            "O leitor do Google ainda está sendo baixado pelo Play Services. Confira a internet e tente de novo em um minuto."
        else m
    }
}
