package ai.groundstudio.talk

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/**
 * Zero-dependency ContentProvider for native Android Share Sheet (내보내기)
 * Serves ONLY ephemeral files placed inside cacheDir/share/ via content://ai.groundstudio.talk.share/<name>
 */
class GroundTalkShareProvider : ContentProvider() {
    companion object {
        const val AUTHORITY = "ai.groundstudio.talk.share"
    }

    override fun onCreate(): Boolean = true

    private fun resolveFile(uri: Uri): File? {
        val ctx = context ?: return null
        val name = uri.lastPathSegment?.replace(Regex("[^A-Za-z0-9._가-힣 -]"), "_") ?: return null
        if (name.isBlank() || name.contains("..")) return null
        val dir = File(ctx.cacheDir, "share").canonicalFile
        val target = File(dir, name).canonicalFile
        if (!target.path.startsWith(dir.path + File.separator)) return null
        return target
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val f = resolveFile(uri) ?: throw FileNotFoundException("invalid_uri")
        if (!f.exists()) throw FileNotFoundException("not_found")
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor {
        val f = resolveFile(uri)
        val cols = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val cursor = MatrixCursor(cols)
        if (f != null && f.exists()) {
            val row = cols.map { col ->
                when (col) {
                    OpenableColumns.DISPLAY_NAME -> f.name
                    OpenableColumns.SIZE -> f.length()
                    else -> null
                }
            }.toTypedArray()
            cursor.addRow(row)
        }
        return cursor
    }

    override fun getType(uri: Uri): String {
        val n = (uri.lastPathSegment ?: "").lowercase()
        return when {
            n.endsWith(".jpg") || n.endsWith(".jpeg") -> "image/jpeg"
            n.endsWith(".png") -> "image/png"
            n.endsWith(".webp") -> "image/webp"
            n.endsWith(".pdf") -> "application/pdf"
            n.endsWith(".apk") -> "application/vnd.android.package-archive"
            n.endsWith(".txt") -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
