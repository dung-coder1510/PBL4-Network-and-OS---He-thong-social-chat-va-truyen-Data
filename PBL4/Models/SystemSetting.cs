using System.ComponentModel.DataAnnotations;

namespace PBL4.Models;

public class SystemSetting
{
    [Key]
    [StringLength(64)]
    public string SettingKey { get; set; } = null!;

    [Required]
    [StringLength(200)]
    public string SettingValue { get; set; } = null!;

    public DateTime UpdatedAt { get; set; }

    public int? UpdatedByUserId { get; set; }
    public User? UpdatedByUser { get; set; }
}
